//! The terminal itself: taken when we begin, and given back whole however we end.

use std::{io, sync::atomic::{AtomicBool, Ordering::SeqCst}};

/// What the outside of the program tells it.
pub enum Outside {
    Bytes(Vec<u8>),
    Resized,
    /// Told to end, or the terminal is gone.
    End,
}

/// A second screen; no wrapping, since every line is placed; the mouse; marks around what is pasted; whether the window has the keys; whether the
/// system goes from day to night; keys that say what was held with them, and where they lie.
const TAKE: &str = "\x1b[?1049h\x1b[?7l\x1b[?1000h\x1b[?1002h\x1b[?1006h\x1b[?2004h\x1b[?1004h\x1b[?2031h\x1b[>5u\x1b[22;0t\x1b[?25l";
const GIVE: &str = "\x1b[?2026l\x1b]8;;\x1b\\\x1b[0m\x1b[<u\x1b[?2031l\x1b[?1004l\x1b[?2004l\x1b[?1006l\x1b[?1002l\x1b[?1000l\x1b[?7h\x1b[?25h\x1b[?1049l\x1b[23;0t";
/// The ground's colour, pictures by Kitty's way, the dots of a cell, and last what every terminal answers.
pub const ASK: &str = "\x1b]11;?\x1b\\\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\\x1b[16t\x1b[c";

static IS_TAKEN: AtomicBool = AtomicBool::new(false);

pub fn take() -> io::Result<()> {
    system::raw()?;
    IS_TAKEN.store(true, SeqCst);
    system::write(TAKE.as_bytes())
}

/// Safe to call at any time and more than once.
pub fn give_back() {
    if IS_TAKEN.swap(false, SeqCst) {
        let _ = system::write(GIVE.as_bytes());
        system::calm();
    }
}

/// Every key as it comes, and nothing else changed: for a terminal of the app that has this one.
pub fn raw_only() -> io::Result<()> {
    system::raw()
}
pub fn calm_only() {
    system::calm();
}

pub fn write(bytes: &[u8]) -> io::Result<()> {
    system::write(bytes)
}

/// A mistake of ours leaves the person with a terminal that works, and says what it was.
pub fn mind_mistakes() {
    let before = std::panic::take_hook();
    // Read now: a mistake may have been one of the texts.
    let last = crate::t!("tui.mistake");
    std::panic::set_hook(Box::new(move |info| {
        give_back();
        before(info);
        eprintln!("{last}");
    }));
}

pub use system::{hold, is_terminal, listen, local, size, stop_here};

#[cfg(unix)]
mod system {
    use super::*;
    use std::{mem::MaybeUninit, os::fd::RawFd, sync::{OnceLock, atomic::AtomicI32}, thread};

    static BEFORE: OnceLock<libc::termios> = OnceLock::new();
    /// Signals write here, for a signal may do next to nothing else.
    static BELL: AtomicI32 = AtomicI32::new(-1);
    static IS_HELD: AtomicBool = AtomicBool::new(false);
    static HAS_LET_GO: AtomicBool = AtomicBool::new(false);
    /// Nobody reads any more: we were told to end.
    static IS_OVER: AtomicBool = AtomicBool::new(false);

    pub fn is_terminal() -> bool {
        unsafe { libc::isatty(0) == 1 && libc::isatty(1) == 1 }
    }

    fn attributes() -> io::Result<libc::termios> {
        let mut now = MaybeUninit::uninit();
        if unsafe { libc::tcgetattr(0, now.as_mut_ptr()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(unsafe { now.assume_init() })
    }

    pub fn raw() -> io::Result<()> {
        let mut raw = attributes()?;
        let _ = BEFORE.set(raw);
        unsafe {
            libc::cfmakeraw(&mut raw);
            if libc::tcsetattr(0, libc::TCSANOW, &raw) != 0 {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(())
    }

    pub fn calm() {
        if let Some(before) = BEFORE.get() {
            unsafe { libc::tcsetattr(0, libc::TCSANOW, before) };
        }
    }

    pub fn write(mut bytes: &[u8]) -> io::Result<()> {
        while !bytes.is_empty() {
            let count = unsafe { libc::write(1, bytes.as_ptr().cast(), bytes.len()) };
            if count > 0 {
                bytes = &bytes[count as usize..];
                continue;
            }
            let error = io::Error::last_os_error();
            match error.kind() {
                io::ErrorKind::Interrupted => {}
                io::ErrorKind::WouldBlock => {
                    let mut out = libc::pollfd { fd: 1, events: libc::POLLOUT, revents: 0 };
                    unsafe { libc::poll(&mut out, 1, 1000) };
                }
                _ => return Err(error),
            }
        }
        Ok(())
    }

    pub fn size() -> Option<(u16, u16)> {
        let mut size = MaybeUninit::<libc::winsize>::zeroed();
        let size = unsafe {
            if libc::ioctl(1, libc::TIOCGWINSZ, size.as_mut_ptr()) != 0 {
                return None;
            }
            size.assume_init()
        };
        (size.ws_col > 0 && size.ws_row > 0).then_some((size.ws_col, size.ws_row))
    }

    extern "C" fn ring(signal: libc::c_int) {
        let word = signal as u8;
        unsafe { libc::write(BELL.load(SeqCst), (&raw const word).cast(), 1) };
    }

    /// Tells what is typed and what the system says, for as long as the program lives.
    pub fn listen(tell: impl Fn(Outside) -> bool + Send + 'static) -> io::Result<()> {
        let mut ends: [RawFd; 2] = [0; 2];
        unsafe {
            if libc::pipe(ends.as_mut_ptr()) != 0 {
                return Err(io::Error::last_os_error());
            }
            for end in ends {
                libc::fcntl(end, libc::F_SETFD, libc::FD_CLOEXEC);
                libc::fcntl(end, libc::F_SETFL, libc::O_NONBLOCK);
            }
            BELL.store(ends[1], SeqCst);
            for signal in [libc::SIGWINCH, libc::SIGTERM, libc::SIGHUP, libc::SIGINT] {
                let mut act: libc::sigaction = std::mem::zeroed();
                act.sa_sigaction = ring as extern "C" fn(libc::c_int) as usize;
                act.sa_flags = libc::SA_RESTART;
                libc::sigaction(signal, &act, std::ptr::null_mut());
            }
            libc::signal(libc::SIGPIPE, libc::SIG_IGN);
        }
        thread::Builder::new().name("keys".into()).stack_size(64 * 1024).spawn(move || {
            while hear(ends[0], &tell) {}
            IS_OVER.store(true, SeqCst);
        })?;
        Ok(())
    }

    fn hear(bell: RawFd, tell: &impl Fn(Outside) -> bool) -> bool {
        let is_held = IS_HELD.load(SeqCst);
        HAS_LET_GO.store(is_held, SeqCst);
        let mut waits = [libc::pollfd { fd: bell, events: libc::POLLIN, revents: 0 }, libc::pollfd { fd: 0, events: libc::POLLIN, revents: 0 }];
        if unsafe { libc::poll(waits.as_mut_ptr(), if is_held { 1 } else { 2 }, -1) } < 0 {
            return io::Error::last_os_error().kind() == io::ErrorKind::Interrupted;
        }
        if waits[0].revents != 0 {
            let mut words = [0_u8; 64];
            let count = unsafe { libc::read(bell, words.as_mut_ptr().cast(), words.len()) };
            let words = &words[..count.max(0) as usize];
            if words.iter().any(|&word| i32::from(word) == libc::SIGWINCH) && !tell(Outside::Resized) {
                return false;
            }
            if words.iter().any(|&word| [libc::SIGTERM, libc::SIGHUP, libc::SIGINT].contains(&i32::from(word))) {
                tell(Outside::End);
                return false;
            }
        }
        if is_held || waits[1].revents == 0 {
            return true;
        }
        let mut bytes = vec![0_u8; 16 * 1024];
        let count = unsafe { libc::read(0, bytes.as_mut_ptr().cast(), bytes.len()) };
        if count > 0 {
            bytes.truncate(count as usize);
            return tell(Outside::Bytes(bytes));
        }
        // The other end is gone, as when a line over SSH is lost.
        if count == 0 || io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
            tell(Outside::End);
            return false;
        }
        true
    }

    /// While another program has the terminal, such as the person's editor, its keys are not ours to read.
    pub fn hold(is_held: bool) {
        IS_HELD.store(is_held, SeqCst);
        let word = 0_u8;
        unsafe { libc::write(BELL.load(SeqCst), (&raw const word).cast(), 1) };
        while HAS_LET_GO.load(SeqCst) != is_held && !IS_OVER.load(SeqCst) {
            thread::yield_now();
        }
    }

    /// Ctrl+Z: back to the shell that began us, until `fg`.
    pub fn stop_here() -> io::Result<()> {
        give_back();
        hold(true);
        unsafe { libc::raise(libc::SIGTSTP) };
        hold(false);
        take()
    }

    /// Year, month from 0, day, hour, minute, second, day of the week from Sunday, day of the year.
    pub fn local(seconds: i64) -> [i32; 8] {
        let mut then = MaybeUninit::<libc::tm>::zeroed();
        let then = unsafe {
            libc::localtime_r(&(seconds as libc::time_t), then.as_mut_ptr());
            then.assume_init()
        };
        [then.tm_year + 1900, then.tm_mon, then.tm_mday, then.tm_hour, then.tm_min, then.tm_sec, then.tm_wday, then.tm_yday]
    }
}

/// shortcut: written from the documents of the console and only checked by the compiler; to be tried on a Windows before it is called supported.
#[cfg(windows)]
mod system {
    use super::*;
    use std::{ffi::c_void, io::{Read, Write}, sync::OnceLock, thread, time::Duration};

    #[repr(C)]
    #[derive(Default)]
    struct Info {
        size: [i16; 2],
        cursor: [i16; 2],
        attributes: u16,
        window: [i16; 4],
        most: [i16; 2],
    }
    #[repr(C)]
    #[derive(Default)]
    struct Then {
        parts: [i32; 9],
    }
    unsafe extern "system" {
        fn GetStdHandle(which: u32) -> *mut c_void;
        fn GetConsoleMode(handle: *mut c_void, mode: *mut u32) -> i32;
        fn SetConsoleMode(handle: *mut c_void, mode: u32) -> i32;
        fn GetConsoleScreenBufferInfo(handle: *mut c_void, info: *mut Info) -> i32;
    }
    unsafe extern "C" {
        fn _localtime64_s(then: *mut Then, seconds: *const i64) -> i32;
    }
    const IN: u32 = -10_i32 as u32;
    const OUT: u32 = -11_i32 as u32;
    static BEFORE: OnceLock<[u32; 2]> = OnceLock::new();
    static IS_HELD: AtomicBool = AtomicBool::new(false);

    fn mode(which: u32) -> Option<u32> {
        let mut mode = 0;
        (unsafe { GetConsoleMode(GetStdHandle(which), &mut mode) } != 0).then_some(mode)
    }
    fn set(which: u32, mode: u32) {
        unsafe { SetConsoleMode(GetStdHandle(which), mode) };
    }
    pub fn is_terminal() -> bool {
        mode(IN).is_some() && mode(OUT).is_some()
    }
    pub fn raw() -> io::Result<()> {
        let (Some(keys), Some(screen)) = (mode(IN), mode(OUT)) else { return Err(io::Error::other("This is no console")) };
        let _ = BEFORE.set([keys, screen]);
        // Without lines, echo and Ctrl+C of its own; keys come as every other terminal sends them. The screen reads the same words.
        set(IN, keys & !(0x1 | 0x2 | 0x4 | 0x40) | 0x200 | 0x80);
        set(OUT, screen | 0x1 | 0x4 | 0x8);
        Ok(())
    }
    pub fn calm() {
        if let Some([keys, screen]) = BEFORE.get() {
            set(IN, *keys);
            set(OUT, *screen);
        }
    }
    pub fn write(bytes: &[u8]) -> io::Result<()> {
        let mut out = io::stdout().lock();
        out.write_all(bytes)?;
        out.flush()
    }
    pub fn size() -> Option<(u16, u16)> {
        let mut info = Info::default();
        if unsafe { GetConsoleScreenBufferInfo(GetStdHandle(OUT), &mut info) } == 0 {
            return None;
        }
        let [left, top, right, foot] = info.window;
        Some(((right - left + 1) as u16, (foot - top + 1) as u16))
    }
    pub fn listen(tell: impl Fn(Outside) -> bool + Send + Sync + 'static) -> io::Result<()> {
        let tell = std::sync::Arc::new(tell);
        let of_size = tell.clone();
        // Nobody tells of a new size among the bytes.
        thread::spawn(move || {
            let mut last = size();
            loop {
                thread::sleep(Duration::from_millis(400));
                let now = size();
                if now != last && !of_size(Outside::Resized) {
                    return;
                }
                last = now;
            }
        });
        thread::spawn(move || loop {
            if IS_HELD.load(SeqCst) {
                thread::sleep(Duration::from_millis(20));
                continue;
            }
            let mut bytes = vec![0_u8; 16 * 1024];
            match io::stdin().read(&mut bytes) {
                Ok(count) if count > 0 => {
                    bytes.truncate(count);
                    if !tell(Outside::Bytes(bytes)) {
                        return;
                    }
                }
                _ => {
                    tell(Outside::End);
                    return;
                }
            }
        });
        Ok(())
    }
    pub fn hold(is_held: bool) {
        IS_HELD.store(is_held, SeqCst);
    }
    /// There is nothing to go back to.
    pub fn stop_here() -> io::Result<()> {
        Ok(())
    }
    pub fn local(seconds: i64) -> [i32; 8] {
        let mut then = Then::default();
        unsafe { _localtime64_s(&mut then, &seconds) };
        let [second, minute, hour, day, month, year, week, of_year, _] = then.parts;
        [year + 1900, month, day, hour, minute, second, week, of_year]
    }
}

