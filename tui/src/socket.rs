//! A line to the core by RFC 6455, as a client on the same computer needs it: no compression is offered, so none comes.

use crate::door::{Refused, Way, connect, head};
use std::{
    io::{self, BufReader, Read, Write},
    net::{Shutdown, TcpStream},
    sync::mpsc::{Sender, channel},
    thread,
    time::Duration,
};

/// The core asks every 30 seconds whether we are there. Nothing for so long, and the line is dead.
const SILENCE: Duration = Duration::from_secs(75);
const LARGEST: u64 = 256 * 1024 * 1024;

pub enum Message {
    Text(String),
    Bytes(Vec<u8>),
}

/// Takes what is to be sent and never waits: a thread of its own writes.
#[derive(Clone)]
pub struct Out {
    frames: Sender<Vec<u8>>,
}
impl Out {
    pub fn text(&self, text: &str) {
        let _ = self.frames.send(framed(1, text.as_bytes()));
    }
    pub fn bytes(&self, bytes: &[u8]) {
        let _ = self.frames.send(framed(2, bytes));
    }
}

pub struct In {
    stream: BufReader<TcpStream>,
    out: Out,
}

pub fn open(way: &Way, path: &str) -> Result<(In, Out), Refused> {
    let mut stream = connect(&way.host)?;
    stream.set_nodelay(true)?;
    // A core that stands still takes nothing: without an end to that, each new line would leave a thread behind.
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    // The key only shows that both sides speak of the same thing.
    let asked = format!(
        "GET {path} HTTP/1.1\r\nHost: {}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: Y2luZGVydHJhY2sgY3Q9PQ==\r\nAuthorization: Bearer {}\r\n\r\n",
        way.host, way.token
    );
    stream.write_all(asked.as_bytes())?;
    let mut reader = BufReader::with_capacity(64 * 1024, stream.try_clone()?);
    let (status, _) = head(&mut reader)?;
    if status != 101 {
        return Err(Refused::new(if status == 401 { "signed-out" } else { "failed" }, format!("CinderTrack answered with {status}.")));
    }
    stream.set_read_timeout(Some(SILENCE))?;
    let (frames, sends) = channel::<Vec<u8>>();
    thread::Builder::new().name("line out".into()).stack_size(64 * 1024).spawn(move || {
        for frame in sends {
            if stream.write_all(&frame).is_err() {
                break;
            }
        }
        let _ = stream.shutdown(Shutdown::Both);
    })?;
    let out = Out { frames };
    Ok((In { stream: reader, out: out.clone() }, out))
}

/// Closes a line from any thread, so that who reads it stops waiting.
pub fn closer(line: &In) -> Option<TcpStream> {
    line.stream.get_ref().try_clone().ok()
}

fn framed(kind: u8, bytes: &[u8]) -> Vec<u8> {
    let mut frame = vec![0x80 | kind];
    match bytes.len() {
        length @ 0..126 => frame.push(0x80 | length as u8),
        length @ 126..65536 => {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(length as u16).to_be_bytes());
        }
        length => {
            frame.push(0x80 | 127);
            frame.extend_from_slice(&(length as u64).to_be_bytes());
        }
    }
    // Asked for by the standard because of proxies in between, of which there are none.
    let mask = [0x37, 0xfa, 0x21, 0x3d];
    frame.extend_from_slice(&mask);
    frame.extend(bytes.iter().enumerate().map(|(index, byte)| byte ^ mask[index % 4]));
    frame
}

impl In {
    /// The next message; an error when the line is over, in whatever way.
    pub fn read(&mut self) -> io::Result<Message> {
        let mut all = Vec::new();
        let mut kind = 0;
        loop {
            let [first, second] = self.take()?;
            let length = match second & 0x7f {
                126 => u64::from(u16::from_be_bytes(self.take()?)),
                127 => u64::from_be_bytes(self.take()?),
                length => u64::from(length),
            };
            if length + all.len() as u64 > LARGEST {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mask = if second & 0x80 != 0 { Some(self.take::<4>()?) } else { None };
            let from = all.len();
            let code = first & 0x0f;
            let mut control = Vec::new();
            let into = if code >= 8 { &mut control } else { &mut all };
            if Read::take(&mut self.stream, length).read_to_end(into)? as u64 != length {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            if let Some(mask) = mask {
                let from = if code >= 8 { 0 } else { from };
                for (index, byte) in into[from..].iter_mut().enumerate() {
                    *byte ^= mask[index % 4];
                }
            }
            match code {
                8 => return Err(io::ErrorKind::ConnectionAborted.into()),
                9 => _ = self.out.frames.send(framed(10, &control)),
                10 => {}
                0..=2 => {
                    kind = kind.max(code);
                    if first & 0x80 == 0 {
                        continue;
                    }
                    return if kind == 2 { Ok(Message::Bytes(all)) } else { String::from_utf8(all).map(Message::Text).map_err(|_| io::ErrorKind::InvalidData.into()) };
                }
                _ => return Err(io::ErrorKind::InvalidData.into()),
            }
        }
    }

    fn take<const N: usize>(&mut self) -> io::Result<[u8; N]> {
        let mut bytes = [0; N];
        self.stream.read_exact(&mut bytes)?;
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn messages_come_whole_in_pieces_and_between_questions() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let way = Way { host: listener.local_addr().unwrap().to_string(), token: "t".into() };
        let core = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            while line != "\r\n" {
                line.clear();
                std::io::BufRead::read_line(&mut reader, &mut line).unwrap();
            }
            stream.write_all(b"HTTP/1.1 101 Switching\r\nUpgrade: websocket\r\n\r\n").unwrap();
            // "one" in two pieces with a ping between them, then 70,000 letters, then the end.
            stream.write_all(&[0x01, 2, b'o', b'n', 0x89, 1, b'?', 0x80, 1, b'e']).unwrap();
            let mut long = vec![0x82, 127];
            long.extend_from_slice(&70_000_u64.to_be_bytes());
            long.extend(vec![b'x'; 70_000]);
            stream.write_all(&long).unwrap();
            let mut pong = [0; 7];
            reader.read_exact(&mut pong).unwrap();
            stream.write_all(&[0x88, 0]).unwrap();
            pong
        });
        let (mut line, _out) = open(&way, "/live").unwrap();
        assert!(closer(&line).unwrap().write_timeout().unwrap().is_some(), "a core that takes nothing any more holds no thread for ever");
        assert!(matches!(line.read().unwrap(), Message::Text(text) if text == "one"));
        assert!(matches!(line.read().unwrap(), Message::Bytes(bytes) if bytes.len() == 70_000));
        assert!(line.read().is_err());
        let pong = core.join().unwrap();
        assert_eq!((pong[0], pong[1], pong[6] ^ pong[2]), (0x8a, 0x81, b'?'));
    }
}
