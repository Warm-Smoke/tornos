//! Запуск дочірніх процесів без вікна консолі.
//! У Windows програма з GUI-підсистемою не має консолі, тож кожен консольний
//! дочірній процес (git, npm, мовні сервери) відкривав би своє вікно.

use std::ffi::OsStr;
use std::process::Command;

/// `Command::new`, що на Windows не відкриває вікно консолі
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
