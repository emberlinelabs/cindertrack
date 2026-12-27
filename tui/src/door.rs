//! The way to the core of this computer: finding it, starting it, being let in, and asking it things.

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value as Json, json};
use std::{
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::{TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, RwLock, atomic::{AtomicBool, Ordering::SeqCst}},
    thread,
    time::{Duration, Instant},
};

/// Why something was not done, in the words of the core or of ours.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Refused {
    pub code: String,
    pub text: String,
    /// What else the core said, such as the files that are in the way.
    pub more: Json,
}
impl Refused {
    pub fn new(code: &str, text: impl Into<String>) -> Self {
        Self { code: code.into(), text: text.into(), more: Json::Null }
    }
    fn away() -> Self {
        Self::new("away", "There is no connection to CinderTrack.")
    }
}
impl From<io::Error> for Refused {
    fn from(_: io::Error) -> Self {
        Self::away()
    }
}

/// Where the core listens and what lets this program in.
#[derive(Clone, Debug, Default)]
pub struct Way {
    /// Such as `127.0.0.1:3010`.
    pub host: String,
    pub token: String,
}

#[derive(Clone)]
pub struct Door {
    pub home: PathBuf,
    way: Arc<RwLock<Way>>,
    /// The person wants it started, also once it has ended.
    wanted: Arc<AtomicBool>,
}

#[derive(Deserialize)]
struct Note {
    address: String,
    secret: String,
}

pub fn home() -> PathBuf {
    let own = env::var_os("CINDERTRACK_HOME").filter(|home| !home.is_empty()).map(PathBuf::from);
    own.unwrap_or_else(|| user_home().join(".cindertrack"))
}
pub fn user_home() -> PathBuf {
    env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_default()
}

/// A new file renamed over the old one, for nobody's eyes but the person's.
pub fn write_private(file: &Path, text: &[u8]) -> io::Result<()> {
    let fresh = file.with_extension(format!("{}.new", std::process::id()));
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&fresh)?.write_all(text)?;
    fs::rename(fresh, file)
}

/// The data folder, where there is none yet: nobody else's to look into, as the core makes it.
pub fn make_home(home: &Path) -> io::Result<()> {
    let mut making = fs::DirBuilder::new();
    making.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut making, 0o700);
    making.create(home)
}

impl Door {
    pub fn new(home: PathBuf) -> Self {
        Self { home, way: Arc::default(), wanted: Arc::default() }
    }

    pub fn way(&self) -> Way {
        self.way.read().unwrap().clone()
    }
    fn note(&self) -> Option<Note> {
        serde_json::from_slice(&fs::read(self.home.join("door.json")).ok()?).ok()
    }
    fn token_file(&self) -> PathBuf {
        self.home.join("ct.json")
    }

    /// Starts the core at the next try, though it ran before.
    pub fn want_start(&self) {
        self.wanted.store(true, SeqCst);
    }
    pub fn is_start_wanted(&self) -> bool {
        self.wanted.load(SeqCst)
    }

    /// Finds the core that works with the data folder, or starts one. `says`: what takes a while.
    pub fn reach(&self, says: &dyn Fn(Waits), may_start: bool) -> Result<Way, Refused> {
        let may_start = self.wanted.swap(false, SeqCst) || may_start;
        let mut started: Option<Child> = None;
        let began = Instant::now();
        let mut is_told = false;
        loop {
            // Only the lock says whether there is one. What stands in a file may be left from a core that crashed, and whoever listens there now must not get our key.
            if is_held(&self.home) {
                if let Some(way) = self.note().and_then(|note| self.let_in(&note)) {
                    *self.way.write().unwrap() = way.clone();
                    // It lives longer than we do, mostly; where it does not, nobody else asks how it ended.
                    thread::spawn(move || started.map(|mut core| core.wait()));
                    return Ok(way);
                }
            } else if let Some(core) = &mut started {
                // Its port is taken, or something it needs is not there: it has said so, and nothing more will come.
                if let Ok(Some(end)) = core.try_wait() {
                    self.log(&format!("it ended after {:.1} s: {end}", began.elapsed().as_secs_f32()));
                    return Err(self.no_answer());
                }
            } else {
                if !may_start {
                    return Err(Refused::new("ended", "CinderTrack does not run."));
                }
                says(Waits::Starts);
                started = Some(self.start()?);
            }
            // Nobody shall look at a word that does not change: what is waited for is said, and stands in the log for whoever looks into it later.
            if !is_told && began.elapsed() > SLOW {
                is_told = true;
                let what = self.lacks();
                self.log(&format!("after {} s ct still waits for {what}", SLOW.as_secs()));
                says(Waits::Long { what, log: self.home.join(LOG).display().to_string() });
            }
            if began.elapsed() > Duration::from_secs(30) {
                self.log(&format!("after 30 s ct still waits for {}", self.lacks()));
                return Err(self.no_answer());
            }
            thread::sleep(Duration::from_millis(25));
        }
    }

    /// Which of the things a core does at its start has not been done.
    fn lacks(&self) -> String {
        let place = |name: &str| self.home.join(name).display().to_string();
        if !is_held(&self.home) { place("core.lock") } else { self.note().map_or_else(|| place("door.json"), |note| note.address) }
    }
    fn log(&self, line: &str) {
        let _ = fs::OpenOptions::new().append(true).create(true).open(self.home.join(LOG)).and_then(|mut log| writeln!(log, "{OURS}{line}"));
    }

    fn let_in(&self, note: &Note) -> Option<Way> {
        let host = note.address.strip_prefix("http://")?.trim_end_matches('/').to_string();
        let kept: Json = fs::read(self.token_file()).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
        let way = Way { host: host.clone(), token: kept["token"].as_str().unwrap_or_default().to_string() };
        if way.token.is_empty() { self.pair(note, host).ok() } else { connect(&way.host).ok().map(|_| way) }
    }

    /// As every device is let in: by a code. This one we may make ourselves, for whoever reads this folder is the person.
    fn pair(&self, note: &Note, host: String) -> Result<Way, Refused> {
        let code: Json = parsed(&request(&Way { host: host.clone(), token: note.secret.clone() }, "POST", "/api/codes", Some(b"{}"), "application/json")?)?;
        let body = json!({ "code": code["code"], "name": "ct" }).to_string();
        let answer: Json = parsed(&request(&Way { host: host.clone(), token: String::new() }, "POST", "/api/pair", Some(body.as_bytes()), "application/json")?)?;
        let token = answer["token"].as_str().ok_or_else(Refused::away)?.to_string();
        let _ = write_private(&self.token_file(), json!({ "token": token }).to_string().as_bytes());
        Ok(Way { host, token })
    }

    /// The core does not know us: signed out, or another data folder than the one our key was of. The next `reach` asks to be let in anew.
    pub fn forget(&self) {
        let _ = fs::remove_file(self.token_file());
    }

    /// As `cindertrack start` does, and in no window of ours: it goes on when we leave.
    fn start(&self) -> Result<Child, Refused> {
        let Some(program) = program() else {
            return Err(no_program());
        };
        let node = env::var_os("CINDERTRACK_NODE").unwrap_or_else(|| "node".into());
        let log_file = self.home.join(LOG);
        // Trying again would not help, so the person is told what is in the way.
        let log = make_home(&self.home).and_then(|()| write_private(&log_file, format!("{OURS}{} {} start, at {}\n", node.to_string_lossy(), program.display(), crate::page::now() / 1000).as_bytes())).and_then(|()| fs::OpenOptions::new().append(true).open(&log_file)).map_err(|why| Refused::new("no-home", format!("{why}: {}", self.home.display())))?;
        let mut command = Command::new(node);
        command.arg(program).arg("start").env("CINDERTRACK_HOME", &self.home).current_dir(user_home()).stdin(Stdio::null()).stdout(log.try_clone()?).stderr(log);
        #[cfg(unix)]
        unsafe {
            // Ctrl+C in this terminal, or closing it, is none of its business.
            std::os::unix::process::CommandExt::pre_exec(&mut command, || if libc::setsid() < 0 { Err(io::Error::last_os_error()) } else { Ok(()) });
        }
        command.spawn().map_err(|_| Refused::new("no-node", "Node is not found, which CinderTrack needs: version 24 or newer."))
    }
    /// Why a core that was just started ended, in its own last words.
    fn no_answer(&self) -> Refused {
        let said = fs::read_to_string(self.home.join(LOG)).unwrap_or_default();
        let last = |ours: bool| said.lines().rev().map(crate::clean::line).find(|line| !line.is_empty() && line.starts_with(OURS) == ours);
        Refused::new("no-answer", last(false).or_else(|| last(true)).unwrap_or_else(|| "CinderTrack does not answer.".into()))
    }

    pub fn ask<T: DeserializeOwned>(&self, method: &str, path: &str, body: Option<&Json>) -> Result<T, Refused> {
        let body = body.map(ToString::to_string);
        parsed(&request(&self.way(), method, path, body.as_deref().map(str::as_bytes), "application/json")?)
    }
    /// Bytes as they are: a picture, or a file.
    pub fn fetch(&self, path: &str) -> Result<Vec<u8>, Refused> {
        request(&self.way(), "GET", path, None, "")
    }
    pub fn send(&self, path: &str, bytes: &[u8]) -> Result<Json, Refused> {
        parsed(&request(&self.way(), "POST", path, Some(bytes), "application/octet-stream")?)
    }
}

/// What takes a moment before there is a line.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Waits {
    Starts,
    /// Longer than it ever should: for this file or address, and where the core writes what it has to say.
    Long { what: String, log: String },
}
const SLOW: Duration = Duration::from_secs(5);
const LOG: &str = "ct-start.log";
/// Before the lines of the log that are ours.
const OURS: &str = "ct: ";

/// The program `cindertrack` this one belongs to: told by who began us, else beside us in the package, or above us in the sources.
pub fn program() -> Option<PathBuf> {
    if let Some(told) = env::var_os("CINDERTRACK_PROGRAM").filter(|told| !told.is_empty()) {
        return Some(told.into());
    }
    let own = env::current_exe().ok()?.canonicalize().ok()?;
    own.ancestors().skip(1).flat_map(|folder| [folder.join("cindertrack.mjs"), folder.join("cindertrack/cindertrack.mjs")]).find(|file| file.is_file())
}

/// Lets the program `cindertrack` do what it does by this name. It has this terminal meanwhile.
pub fn command(given: &[String]) -> Result<i32, Refused> {
    let Some(program) = program() else { return Err(no_program()) };
    let node = env::var_os("CINDERTRACK_NODE").unwrap_or_else(|| "node".into());
    let ended = Command::new(&node).arg(program).args(given).status().map_err(|why| Refused::new("no-node", format!("{}: {why}", node.to_string_lossy())))?;
    Ok(ended.code().unwrap_or(1))
}
fn no_program() -> Refused {
    Refused::new("no-program", &crate::t!("tui.noProgram"))
}

/// Whether a core works with this folder now. It holds a lock of SQLite's on `core.lock` (`core/hold.ts`): the byte that means "somebody writes".
#[cfg(unix)]
pub fn is_held(home: &Path) -> bool {
    use std::os::fd::AsRawFd;
    let Ok(file) = fs::File::open(home.join("core.lock")) else { return false };
    let mut lock: libc::flock = unsafe { std::mem::zeroed() };
    lock.l_type = libc::F_WRLCK as _;
    lock.l_whence = libc::SEEK_SET as _;
    lock.l_start = 0x4000_0001;
    lock.l_len = 1;
    unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETLK, &mut lock) == 0 && lock.l_type != libc::F_UNLCK as libc::c_short }
}
/// shortcut: the note alone, which a crashed core leaves behind; to ask for the lock as SQLite does on Windows.
#[cfg(not(unix))]
pub fn is_held(home: &Path) -> bool {
    let note = fs::read(home.join("door.json")).ok().and_then(|text| serde_json::from_slice::<Note>(&text).ok());
    note.is_some_and(|note| note.address.strip_prefix("http://").is_some_and(|host| connect(host).is_ok()))
}

fn parsed<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, Refused> {
    serde_json::from_slice(if bytes.is_empty() { b"{}" } else { bytes }).map_err(|_| Refused::new("not-understood", "CinderTrack answered with something ct does not understand."))
}

/// The system itself would try for more than a minute where nobody answers, and one is waiting before the screen.
pub fn connect(host: &str) -> io::Result<TcpStream> {
    let mut last = io::Error::from(io::ErrorKind::AddrNotAvailable);
    for place in host.to_socket_addrs()? {
        match TcpStream::connect_timeout(&place, Duration::from_secs(3)) {
            Ok(stream) => return Ok(stream),
            Err(why) => last = why,
        }
    }
    Err(last)
}

/// One question over HTTP/1.1, to this computer only.
fn request(way: &Way, method: &str, path: &str, body: Option<&[u8]>, kind: &str) -> Result<Vec<u8>, Refused> {
    let mut stream = connect(&way.host)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(120)))?;
    let mut head = format!("{method} {path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n", way.host);
    if !way.token.is_empty() {
        head += &format!("Authorization: Bearer {}\r\n", way.token);
    }
    if let Some(body) = body {
        head += &format!("Content-Type: {kind}\r\nContent-Length: {}\r\n", body.len());
    }
    head += "\r\n";
    let mut all = head.into_bytes();
    all.extend_from_slice(body.unwrap_or_default());
    // Whoever refuses a large thing may do so before it has all of it.
    let sent = stream.write_all(&all);
    let (status, bytes) = answer(BufReader::new(stream)).map_err(|error| sent.err().unwrap_or(error))?;
    if (200..300).contains(&status) {
        return Ok(bytes);
    }
    let said: Json = serde_json::from_slice(&bytes).unwrap_or_default();
    let of = |name: &str| said["error"][name].as_str().unwrap_or_default().to_string();
    Err(if of("code").is_empty() { Refused::new("failed", format!("CinderTrack answered with {status}.")) } else { Refused { code: of("code"), text: of("text"), more: said["error"].clone() } })
}

/// Status and headers, each name in small letters.
pub fn head(stream: &mut impl BufRead) -> io::Result<(u16, Vec<(String, String)>)> {
    let mut line = String::new();
    let next = |stream: &mut dyn BufRead, line: &mut String| -> io::Result<()> {
        line.clear();
        if stream.take(64 * 1024).read_line(line)? == 0 { Err(io::ErrorKind::UnexpectedEof.into()) } else { Ok(()) }
    };
    next(stream, &mut line)?;
    let status = line.split(' ').nth(1).and_then(|code| code.parse().ok()).ok_or(io::ErrorKind::InvalidData)?;
    let mut headers = Vec::new();
    loop {
        next(stream, &mut line)?;
        let Some((name, value)) = line.trim_end().split_once(':') else { return Ok((status, headers)) };
        headers.push((name.to_ascii_lowercase(), value.trim().to_string()));
    }
}

fn answer(mut stream: impl BufRead) -> io::Result<(u16, Vec<u8>)> {
    let (status, headers) = head(&mut stream)?;
    let of = |name: &str| headers.iter().find(|(one, _)| one == name).map(|(_, value)| value.as_str());
    let mut bytes = Vec::new();
    if of("transfer-encoding") == Some("chunked") {
        loop {
            let mut size = String::new();
            stream.read_line(&mut size)?;
            let size = u64::from_str_radix(size.trim().split(';').next().unwrap_or_default(), 16).map_err(|_| io::ErrorKind::InvalidData)?;
            let before = bytes.len() as u64;
            (&mut stream).take(size).read_to_end(&mut bytes)?;
            if bytes.len() as u64 - before != size {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            stream.read_line(&mut String::new())?;
            if size == 0 {
                return Ok((status, bytes));
            }
        }
    }
    match of("content-length").and_then(|length| length.parse::<u64>().ok()) {
        Some(length) => {
            stream.take(length).read_to_end(&mut bytes)?;
            if bytes.len() as u64 != length {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
        }
        None => _ = stream.read_to_end(&mut bytes)?,
    }
    Ok((status, bytes))
}

/// One part of an address, for names that may hold anything.
pub fn quoted(text: &str) -> String {
    let mut all = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) { all.push(char::from(byte)) } else { all += &format!("%{byte:02X}") }
    }
    all
}

/// Twelve letters nobody else has, as `protocol/ids.ts` makes them.
pub fn new_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    let signs = b"abcdefghijklmnopqrstuvwxyz0123456789";
    // Keyed by the system with random numbers, another one each time.
    let mut number = std::hash::RandomState::new().build_hasher().finish();
    (0..12).map(|_| { let sign = signs[(number % 36) as usize]; number /= 36; char::from(sign) }).collect()
}

/// The id of something new that is to live where `beside` does: on another machine it carries that machine's own in front.
pub fn id_beside(beside: &str, id: &str) -> String {
    beside.split_once('~').map_or_else(|| id.to_string(), |(machine, _)| format!("{machine}~{id}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_are_read_whole_or_not_at_all() {
        let read = |text: &str| answer(BufReader::new(text.as_bytes())).map(|(status, bytes)| (status, String::from_utf8(bytes).unwrap()));
        assert_eq!(read("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nokX").unwrap(), (200, "ok".into()));
        assert_eq!(read("HTTP/1.1 404 No\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2;x=y\r\nde\r\n0\r\n\r\n").unwrap(), (404, "abcde".into()));
        assert!(read("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nshort").is_err());
        assert!(read("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\nshort").is_err());
        assert!(read("nonsense").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn what_is_kept_is_for_the_person_alone() {
        use std::os::unix::fs::PermissionsExt;
        let home = env::temp_dir().join(format!("ct-home-{}", new_id())).join("data");
        make_home(&home).unwrap();
        write_private(&home.join("ct.json"), b"{}").unwrap();
        let mode = |file: &Path| fs::metadata(file).unwrap().permissions().mode() & 0o777;
        assert_eq!([mode(&home), mode(&home.join("ct.json"))], [0o700, 0o600]);
        // Where no folder can be made, that is said, and is no lost connection.
        assert_eq!(Door::new(home.join("ct.json/data")).start().map(|_| ()).map_err(|why| why.code), Err("no-home".into()));
        fs::remove_dir_all(home.parent().unwrap()).unwrap();
    }

    #[test]
    fn ids_are_like_those_of_the_app() {
        let ids: std::collections::HashSet<_> = (0..1000).map(|_| new_id()).collect();
        assert!(ids.len() == 1000 && ids.iter().all(|id| id.len() == 12 && id.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())));
        assert_eq!(quoted("a b/ü"), "a%20b%2F%C3%BC");
    }
}
