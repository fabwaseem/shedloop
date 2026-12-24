# Installing Shedloop

Download only from the [releases page](https://github.com/fabwaseem/shedloop/releases). The builds are **not signed** with a paid
certificate, so your system cannot say who made them. Check the file first, then allow it.

## Check your download

`SHA256SUMS.txt` on the same page lists the right value for each file. Compare it with:

| System | Command |
|---|---|
| Windows (PowerShell) | `Get-FileHash .\Shedloop_0.1.0_x64-setup.exe` |

If the values differ, delete the file.

## Windows 10 and 11

1. Run the `-setup.exe` file. It installs for your account only and needs no administrator rights.
2. Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
3. If your PC has no Microsoft WebView2, the installer downloads it from Microsoft.

4. If Microsoft's Visual C++ runtime is missing, the installer says so and offers Microsoft's download. Without it Shedloop does not
   start and Windows reports that `MSVCP140.dll` was not found. You can also get it from <https://aka.ms/vs/17/release/vc_redist.x64.exe>.

Windows "N" editions need Microsoft's free Media Feature Pack first.

## Removing it

Uninstall it like any other program. Your songs and practice data stay, so nothing is lost by accident. To delete them too, remove
the library folder:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\app.shedloop.desktop` |

If you moved the library, Settings, Library and data shows where it is.
