<picture>
  <source media="(max-width: 767px)" srcset="docs/banner-phone.webp">
  <img src="docs/banner.webp" width="100%" alt="mca-plugin-tracker. Reads and updates your issues in Linear or GitHub Issues.">
</picture>

# mca-plugin-tracker

A plugin for [manguito-code-agency](https://github.com/manguito-code-agency/manguito-code-agency) that reads and updates issues in Linear or GitHub Issues from your coding agent.

## What it does

- Lists and opens issues, creates them, comments, keeps one progress comment per issue, links a pull request and moves an issue.
- Never moves an issue backwards.
- Keeps an update that could not be sent (offline, signed out, no permission, plan limit) in the workspace and sends it later.
- Adds the `tracker-issues` skill and a short rule: ticket first, the ID in the branch name and the pull request.

## Install

```sh
mca plugin add tracker
```

If `mca` is not found, run it as `node <engine>/current/bin/mca.mjs`, the line `mca init` prints; by default `<engine>` is `~/Documents/Projects/.manguito-code-agency`.

GitHub Issues is the usual choice. In your own terminal, setup starts by itself after the install and checks your sign-in. A script, an agent or `--yes` needs every setting given with `--plugin-config`; the install then prints the line to run. You can also pick the plugin in `mca plugins`. It needs kit 0.3.8 or newer.

## Requirements

You pick one adapter when you install.

| Adapter      | For           | Needs                                                                    | Sign-in                                 |
| ------------ | ------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| `github`     | GitHub Issues | [GitHub CLI](https://cli.github.com) `gh` 2.40.0 or newer                | `gh auth login`                         |
| `linear`     | Linear        | [`linear-cli`](https://github.com/schpet/linear-cli) 4.1.0 or newer      | `linear auth login` (or `--oauth`)      |
| `linear-mcp` | Linear        | Linear's remote MCP server, `https://mcp.linear.app/mcp`, in the harness | In **each** harness, see the list below |

- `linear-cli` is a community project by Peter Schilling and contributors, under the ISC licence. It is not made by Linear.
- `brew install schpet/tap/linear` installs it on macOS. Its releases page has the other systems.
- With `linear-mcp`, every harness needs its own sign-in: in Claude Code run `/mcp`; in Antigravity sign in to `linear` in its MCP settings. With `linear` and `github`, one sign-in serves every harness.

The plugin holds no token. It never runs `linear auth token` or `gh auth token`.

## Setup

```sh
node .agents/core/bin/mca.mjs plugin tracker setup
node .agents/core/bin/mca.mjs plugin tracker test
```

Setup runs by itself when you install in your own terminal; run it again any time. `setup` checks the sign-in and, when something is missing, says the one thing to do. `test` reads, never writes. With `linear-mcp` neither can check anything, because the sign-in lives in the harness.

Settings asked at install: the adapter; for `linear` the workspace slug and team key; for `linear-mcp` the team key. They are kept in `~/.config/mca/tracker.json`.

## Use

Ask your agent for an issue, or run a job yourself:

```sh
node .agents/core/bin/mca.mjs provide tracker <job> --in .agents/state/requests/tracker-<id>.json
```

Jobs: `list`, `get`, `create`, `comment`, `progress`, `link-pr`, `move`, `pending`, `send`. The request fields are in `skills/issues/SKILL.md`.

The `mca provide` command, which calls this plugin, needs kit 0.3.1 or newer.

`repo` is a GitHub name (`owner/name`) or a folder of the workspace written with `./` (`./apps/web`). Leave it out to use the workspace's own `origin`. A value without `./` that is also a folder with another `origin` is refused. Replies and waiting updates name the real `owner/name`, or the Linear workspace and team.

States are `todo`, `in-progress`, `in-review`, `done` and `canceled`. With Linear, `in-review` needs a status named exactly `In Review`.

| State         | Linear                       | GitHub Issues            |
| ------------- | ---------------------------- | ------------------------ |
| `todo`        | first `unstarted` status     | nothing                  |
| `in-progress` | first `started` status       | assigns the issue to you |
| `in-review`   | the status named `In Review` | nothing                  |
| `done`        | first `completed` status     | closes it as completed   |
| `canceled`    | first `canceled` status      | closes it as not planned |

GitHub Issues has no cycles. `list` with `project` means a milestone there. A pull request is linked with one comment on GitHub and with an issue link on Linear.

## Waiting updates

`send` delivers on its own only what this plugin wrote and signed in this workspace, for the adapter, workspace and team you have set now, and less than 30 days ago. Everything else (an entry written by hand or by the kit, one that was changed or copied from another workspace, one for another team, an old one) is listed under `needsOwner` and goes out only when you name it. An unsigned one also needs the `hash` that `pending` returns for that `entry`; if the content changes after you saw it, the send is refused. A file that cannot be understood, or a sent record put back as waiting, is listed under `unreadable` and is never used.

The signature uses a random key in `~/.config/mca/tracker.key`, never printed. A key or a `~/.config/mca` folder that is a link is refused, and so is one that another user owns or can open (ownership and mode are not checked on Windows). Signing covers the whole entry and the folder path of the workspace, so moving the workspace folder makes waiting updates need you.

A signed update counts as sent while a record in `done/` names it, also when it was merged into another or replaced by a newer one, so putting its file back sends nothing.

What it does not stop: a program that already runs as you can read the key; and someone who can write in the workspace can put back a copy of a signed update within 30 days once no record in `done/` names it (the record was deleted, or it is older than the last 200), so it is sent again to the same place.

## Update

```sh
mca plugin update tracker
```

## Remove

```sh
mca plugin remove tracker
```

The settings file stays in `~/.config/mca/`, and unsent updates stay in `.agents/state/tracker/`.

## What it reads and writes

| Path                                      | Use                                                               |
| ----------------------------------------- | ----------------------------------------------------------------- |
| `~/.config/mca/tracker.json`              | reads the settings                                                |
| `~/.config/mca/tracker.key`               | the signing key, created on first use                             |
| `~/.config/mca/tracker-cwd/`              | the folder `gh` and `linear` run in; holds an empty `linear.toml` |
| `.agents/state/tracker/pending/`, `done/` | updates waiting to be sent, and the last 200 sent                 |
| `.agents/state/tracker/progress/`         | the signed ID of the progress comment of each issue               |
| `.agents/state/tracker/lock`, `read-*`    | one call at a time; reads in progress in `linear-mcp`             |
| `<repo>/.git/config`                      | reads `origin`, when `repo` is a folder or left out               |

It runs `gh` or `linear`, found on `PATH` outside the workspace, without a shell. Those programs talk to GitHub or Linear. The plugin itself opens no network connection.

Issue titles, descriptions, comments, what you write in an update and the pull request address are sent to the tracker you chose.

A repository cannot redirect `linear`: it runs outside every repository, ignores `.env` files, and gets the workspace from your settings. `LINEAR_API_KEY`, `GH_TOKEN`, `GITHUB_TOKEN` and proxy variables in your environment are not passed on, so a network that needs `HTTPS_PROXY` will look offline.

## Limits

- Text written by other people is cleaned and cut before your agent sees it, and marked as data. That lowers the risk of a hostile issue steering an agent; it does not remove it.
- Only the progress comment this plugin recorded itself is edited. Without that record (another machine, a deleted file) a new one is added. On GitHub it must also be your own and carry the hidden mark the plugin adds. One exception: after a send that may have reached GitHub (a crash, a lost connection), your own marked comment with the same text is taken as the one just posted, and is edited from then on.
- A list holds 50 issues, an issue 50 comments (the reply says `truncated` when more may exist), a text you send 60,000 characters, the staging area 200 signed updates, a reply 100 waiting rows, 50 `needsOwner` and 50 `unreadable` items (with the full counts).
- GitHub: `github.com` only, not GitHub Enterprise.
- Sign-in through the `LINEAR_API_KEY` or `GH_TOKEN` variables alone does not work; use the program's own sign-in.
- Windows: only `gh.exe` and `linear.exe` are run, not `.cmd` wrappers such as the npm one. Tested on macOS only.
- After a failure that may have reached the tracker, `send` looks for the comment or issue before sending again. That search can miss something Linear has not indexed yet, and then a duplicate is possible.
- An update that can never be sent (the issue is gone) stays listed until you delete its file in `.agents/state/tracker/pending/`.
- `linear-mcp` tool names (`list_issues`, `get_issue`, `list_comments`, `save_issue`, `save_comment`) follow Linear's server and may change on its side.
