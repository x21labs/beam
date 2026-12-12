use std::{fs, path::Path};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::AppHandle;

use crate::core::search::{ItemKind, ItemRecord};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum TerminalId {
    Automatic,
    AppleTerminal,
    WindowsTerminal,
    CommandPrompt,
    Alacritty,
    Warp,
}

impl TerminalId {
    pub fn from_storage(value: &str) -> Self {
        match value {
            "apple_terminal" => Self::AppleTerminal,
            "windows_terminal" => Self::WindowsTerminal,
            "command_prompt" => Self::CommandPrompt,
            "alacritty" => Self::Alacritty,
            "warp" => Self::Warp,
            _ => Self::Automatic,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Automatic => "automatic",
            Self::AppleTerminal => "apple_terminal",
            Self::WindowsTerminal => "windows_terminal",
            Self::CommandPrompt => "command_prompt",
            Self::Alacritty => "alacritty",
            Self::Warp => "warp",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Automatic => "Automatic",
            Self::AppleTerminal => "Apple Terminal",
            Self::WindowsTerminal => "Windows Terminal",
            Self::CommandPrompt => "Command Prompt",
            Self::Alacritty => "Alacritty",
            Self::Warp => "Warp",
        }
    }

    fn unavailable_error(self) -> String {
        format!(
            "{} is unavailable. Choose another terminal in Settings → General.",
            self.label()
        )
    }
}

#[derive(Serialize, Type)]
pub struct TerminalOption {
    id: TerminalId,
    label: &'static str,
    available: bool,
}

pub(crate) fn options(preferred: TerminalId) -> Vec<TerminalOption> {
    let mut choices = vec![TerminalId::Automatic];
    choices.extend_from_slice(platform::AUTOMATIC);
    choices.extend([TerminalId::Alacritty, TerminalId::Warp]);
    if !choices.contains(&preferred) {
        choices.push(preferred);
    }
    choices
        .into_iter()
        .map(|id| TerminalOption {
            id,
            label: id.label(),
            available: id == TerminalId::Automatic || platform::resolve(id).is_some(),
        })
        .filter(|option| option.available || option.id == preferred)
        .collect()
}

pub(crate) fn ensure_available(terminal: TerminalId) -> Result<(), String> {
    if terminal == TerminalId::Automatic || platform::resolve(terminal).is_some() {
        Ok(())
    } else {
        Err(terminal.unavailable_error())
    }
}

pub(crate) fn working_directory<'a>(
    item: &'a ItemRecord,
    roots: &[String],
) -> Result<&'a Path, String> {
    let path = Path::new(&item.path);
    let directory = match item.kind {
        ItemKind::Folder if path.is_dir() => Some(path),
        ItemKind::File if path.is_file() => path.parent(),
        _ => None,
    }
    .filter(|directory| directory.is_absolute())
    .ok_or("Open in Terminal requires a file or folder that still exists.")?;

    let resolved = fs::canonicalize(directory)
        .map_err(|error| format!("Couldn’t access the working directory: {error}"))?;
    if !roots
        .iter()
        .any(|root| fs::canonicalize(root).is_ok_and(|root| resolved.starts_with(root)))
    {
        return Err("The working directory is outside Beam’s search scope.".into());
    }
    Ok(directory)
}

pub(crate) fn open(app: &AppHandle, preferred: TerminalId, directory: &Path) -> Result<(), String> {
    let launch = |terminal: TerminalId, target: &Path| {
        platform::launch(app, terminal, target, directory)
            .map_err(|error| format!("Couldn’t open {}: {error}", terminal.label()))
    };
    if preferred != TerminalId::Automatic {
        let target = platform::resolve(preferred).ok_or_else(|| preferred.unavailable_error())?;
        return launch(preferred, &target);
    }

    let mut last_error = "No supported terminal is available. Check Settings → General.".into();
    for &terminal in platform::AUTOMATIC {
        if let Some(target) = platform::resolve(terminal) {
            match launch(terminal, &target) {
                Ok(()) => return Ok(()),
                Err(error) => last_error = error,
            }
        }
    }
    Err(last_error)
}

#[cfg(any(target_os = "macos", target_os = "windows", test))]
fn warp_uri(directory: &Path) -> Result<String, String> {
    use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

    let path = directory
        .to_str()
        .ok_or("Warp requires a valid Unicode directory path.")?;
    Ok(format!(
        "warp://action/new_tab?path={}",
        utf8_percent_encode(path, NON_ALPHANUMERIC)
    ))
}

#[cfg(target_os = "macos")]
mod platform {
    use std::{path::PathBuf, process::Command};

    use objc2::rc::autoreleasepool;
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::NSString;

    use super::{warp_uri, AppHandle, Path, TerminalId};

    pub const AUTOMATIC: &[TerminalId] = &[TerminalId::AppleTerminal];

    pub fn resolve(terminal: TerminalId) -> Option<PathBuf> {
        let bundle = match terminal {
            TerminalId::AppleTerminal => "com.apple.Terminal",
            TerminalId::Alacritty => "org.alacritty",
            TerminalId::Warp => "dev.warp.Warp-Stable",
            _ => return None,
        };
        autoreleasepool(|_| {
            let url = NSWorkspace::sharedWorkspace()
                .URLForApplicationWithBundleIdentifier(&NSString::from_str(bundle))?;
            Some(PathBuf::from(url.path()?.to_string())).filter(|path| path.is_dir())
        })
    }

    pub fn launch(
        _app: &AppHandle,
        terminal: TerminalId,
        target: &Path,
        directory: &Path,
    ) -> Result<(), String> {
        let mut command = Command::new("/usr/bin/open");
        match terminal {
            TerminalId::AppleTerminal => command.arg("-a").arg(target).arg(directory),
            TerminalId::Alacritty => command
                .args(["-n", "-a"])
                .arg(target)
                .args(["--args", "--working-directory"])
                .arg(directory),
            TerminalId::Warp => command.arg("-a").arg(target).arg(warp_uri(directory)?),
            _ => return Err(terminal.unavailable_error()),
        };
        let output = command.output().map_err(crate::error_message)?;
        if output.status.success() {
            Ok(())
        } else {
            let detail = String::from_utf8_lossy(&output.stderr);
            match detail.trim() {
                "" => Err("macOS couldn’t launch the terminal.".into()),
                message => Err(message.into()),
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use std::{
        env,
        ffi::{OsStr, OsString},
        fs,
        os::windows::{ffi::OsStringExt, process::CommandExt},
        path::{Component, PathBuf, Prefix},
        process::Command,
    };

    use tauri_plugin_opener::OpenerExt;
    use windows::{
        core::{w, PCWSTR, PWSTR},
        Win32::{
            System::{SystemInformation::GetSystemDirectoryW, Threading::CREATE_NEW_CONSOLE},
            UI::Shell::{AssocQueryStringW, ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE},
        },
    };

    use super::{warp_uri, AppHandle, Path, TerminalId};

    pub const AUTOMATIC: &[TerminalId] = &[TerminalId::WindowsTerminal, TerminalId::CommandPrompt];

    pub fn resolve(terminal: TerminalId) -> Option<PathBuf> {
        match terminal {
            TerminalId::WindowsTerminal => {
                from_env("LOCALAPPDATA", r"Microsoft\WindowsApps\wt.exe")
                    .or_else(|| from_path("wt.exe"))
            }
            TerminalId::CommandPrompt => system_cmd(),
            TerminalId::Alacritty => from_env("ProgramFiles", r"Alacritty\alacritty.exe")
                .or_else(|| from_path("alacritty.exe")),
            TerminalId::Warp => warp_handler(),
            _ => None,
        }
    }

    fn from_env(variable: &str, path: &str) -> Option<PathBuf> {
        executable(PathBuf::from(env::var_os(variable)?).join(path))
    }

    fn from_path(name: &str) -> Option<PathBuf> {
        env::split_paths(&env::var_os("PATH")?)
            .find_map(|directory| executable(directory.join(name)))
    }

    fn executable(path: PathBuf) -> Option<PathBuf> {
        // An App Execution Alias is a reparse point rather than a regular executable file.
        (path.is_absolute() && fs::symlink_metadata(&path).is_ok_and(|metadata| !metadata.is_dir()))
            .then_some(path)
    }

    fn system_cmd() -> Option<PathBuf> {
        let mut path = [0u16; 260];
        let length = unsafe { GetSystemDirectoryW(Some(&mut path)) } as usize;
        if length == 0 || length >= path.len() {
            return None;
        }
        executable(PathBuf::from(OsString::from_wide(&path[..length])).join("cmd.exe"))
    }

    fn warp_handler() -> Option<PathBuf> {
        let mut length = 0;
        unsafe {
            let _ = AssocQueryStringW(
                ASSOCF_IS_PROTOCOL,
                ASSOCSTR_EXECUTABLE,
                w!("warp"),
                PCWSTR::null(),
                None,
                &mut length,
            );
        }
        if length == 0 {
            return None;
        }
        let mut path = vec![0u16; length as usize];
        unsafe {
            AssocQueryStringW(
                ASSOCF_IS_PROTOCOL,
                ASSOCSTR_EXECUTABLE,
                w!("warp"),
                PCWSTR::null(),
                Some(PWSTR(path.as_mut_ptr())),
                &mut length,
            )
            .ok()
            .ok()?;
        }
        let end = path.iter().position(|&character| character == 0)?;
        let target = PathBuf::from(OsString::from_wide(&path[..end]));
        if !target
            .file_name()?
            .eq_ignore_ascii_case(OsStr::new("warp.exe"))
        {
            return None;
        }
        executable(target)
    }

    pub fn launch(
        app: &AppHandle,
        terminal: TerminalId,
        target: &Path,
        directory: &Path,
    ) -> Result<(), String> {
        let mut command = Command::new(target);
        match terminal {
            TerminalId::WindowsTerminal => {
                command.current_dir(directory).args(["new-tab", "-d", "."])
            }
            TerminalId::CommandPrompt => {
                if matches!(directory.components().next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::UNC(..) | Prefix::VerbatimUNC(..)))
                {
                    return Err("Command Prompt can’t start in a network share. Choose Windows Terminal or another terminal.".into());
                }
                command
                    .current_dir(directory)
                    .creation_flags(CREATE_NEW_CONSOLE.0)
                    .arg("/D")
            }
            TerminalId::Alacritty => command.arg("--working-directory").arg(directory),
            TerminalId::Warp => {
                return app
                    .opener()
                    .open_url(warp_uri(directory)?, None::<&str>)
                    .map_err(crate::error_message);
            }
            _ => return Err(terminal.unavailable_error()),
        };
        command.spawn().map(|_| ()).map_err(crate::error_message)
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    use std::path::PathBuf;

    use super::{AppHandle, Path, TerminalId};

    pub const AUTOMATIC: &[TerminalId] = &[];

    pub fn resolve(_terminal: TerminalId) -> Option<PathBuf> {
        None
    }

    pub fn launch(
        _app: &AppHandle,
        terminal: TerminalId,
        _target: &Path,
        _directory: &Path,
    ) -> Result<(), String> {
        Err(terminal.unavailable_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_uses_a_folder_or_the_files_parent_in_scope() {
        let root = tempfile::tempdir().unwrap();
        let directory = root.path().join("Documents & résumé; #100%");
        fs::create_dir(&directory).unwrap();
        let file = directory.join("notes.txt");
        fs::write(&file, "notes").unwrap();
        let item = |kind, path: &Path| ItemRecord {
            kind,
            name: String::new(),
            path: path.to_str().unwrap().to_owned(),
        };
        let roots = [root.path().to_str().unwrap().to_owned()];
        let folder = item(ItemKind::Folder, &directory);
        assert_eq!(working_directory(&folder, &roots).unwrap(), directory);
        assert!(working_directory(&folder, &[]).is_err());
        assert!(working_directory(&item(ItemKind::App, &directory), &roots).is_err());
        let document = item(ItemKind::File, &file);
        assert_eq!(working_directory(&document, &roots).unwrap(), directory);
        fs::remove_file(file).unwrap();
        assert!(working_directory(&document, &roots).is_err());
    }

    #[test]
    fn warp_path_is_one_literal_query_parameter() {
        for path in [
            "/Documents/résumé & notes; #100%",
            r"C:\Documents\résumé & notes; #100%",
        ] {
            let uri = warp_uri(Path::new(path)).unwrap();
            let encoded = uri.strip_prefix("warp://action/new_tab?path=").unwrap();
            assert!(!encoded.contains(['&', '#', ';', ' ']));
            assert_eq!(
                percent_encoding::percent_decode_str(encoded)
                    .decode_utf8()
                    .unwrap(),
                path
            );
        }
    }
}
