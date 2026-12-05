//! Starting child processes without a console window.
//! On Windows a GUI-subsystem app has no console, so every console child
//! process (git, npm, language servers) would open its own window.

use std::ffi::OsStr;
use std::process::Command;

/// `Command::new` that opens no console window on Windows
pub fn command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}
