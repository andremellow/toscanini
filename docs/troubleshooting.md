# When something looks wrong

Start with `toscanini doctor`, inside the project. It says what is missing or different.

- **The agents are not showing up.** Start a new conversation in the project. One that was open before `toscanini init` has not read the instructions. In Codex, trust the project, and then its hooks with `/hooks`.
- **npm says that the file `toscanini` exists.** An older copy is linked. Run `npm uninstall -g toscanini` and install again.
- **The flow changed in Studio and in the repository.** `toscanini update` stops and shows the two commands. You choose which one to keep.
- **You want to see what an update does first.** `toscanini update --dry-run` changes nothing. Files you changed by hand are kept.

Still stuck? [Open an issue](https://github.com/andremellow/toscanini/issues).

## With fixed agents, the earlier version

- Run `toscanini inspect` to review detection without writing.
- Resolve reported conflicts by hand; the installer never overwrites an unmanaged file.
- Review the Git diff to roll back generated changes. No automatic deletion is performed.
- If the command center says **Demo telemetry**, it is using representative events. Connect a supported App Server bridge or emit the documented JSON event contract before relying on it as live evidence.
