# Herdr dotfiles

A portable snapshot of my custom [Herdr desktop](https://github.com/herdrdev/herdr-app) mods. The repository contains the actual mod files, including local changes, so installation does not depend on downloading the original repositories.

![Diagram showing how the installers copy saved mods into Herdr Desktop while preserving existing mods](docs/installation-flow.png)

## Included mods

- better-changes
- code-studio
- editable-files
- editor-links
- file-editor
- file-explorer

These are desktop app mods, not Herdr core CLI plugins. The mods bundled with Herdr are installed by the app itself and are not included here.

## Install

Install Herdr desktop, clone this repository, and close Herdr. On Windows, run the following from PowerShell in the repository directory:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

On macOS, Linux, or Git Bash on Windows, run:

```bash
bash install.sh
```

Open Herdr afterward. Both scripts copy each saved mod into `~/.config/herdr-app/mods` by default. They honor `HERDR_APP_HOME`, then `XDG_CONFIG_HOME`. To specify a destination explicitly, run `bash install.sh /path/to/herdr-app`, or in PowerShell:

```powershell
.\install.ps1 -HerdrHome 'C:\path\to\herdr-app'
```

Existing mod folders are skipped and never replaced. To update one, first move or back up its existing folder yourself, then run the installer again. The script does not remove other mods or change layouts. Some mods may need to be added to a layout or enabled in Herdr before they are visible; their dependencies and platform-specific features may also vary.

## Update the snapshot

After changing a mod, copy its folder from your Herdr app home (`~/.config/herdr-app/mods/<name>`) into this repository's `mods/<name>` folder. Review the diff before committing. Do not add credentials, private data, generated state, or environment files. The snapshot does not include mod state, settings, layouts, themes, or Herdr core plugins.

Mod code runs with your user permissions. Review any mod before installing it on another computer.
