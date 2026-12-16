# Personal bots

Open **Bots** from the sidebar or use **Open bots** in the command palette. Select the server that has your connections, then choose **New bot**. Give the bot a name and a purpose. Each request opens an ordinary T3 Code thread. Continue the work there.

## Keep requests separate

- For email, enter one Gmail address already connected to Codex. Use a separate bot for each account or role. **Check mail** asks for new information and suggested follow-ups. You can also type a specific request.
- Under **Purpose and memory**, save only the terms, preferences and criteria that apply to every request for this bot. T3 includes the current notes with each turn. It does not copy mail or replies into these notes. Keep secrets out of them.
- Choose a separate folder or reuse a project's workspace. The folder, account and GitHub Project stay fixed. To use another source, create a new bot.

The selected account is an instruction to the model. It retains access to its connected tools, other accounts and any shared provider memory. A shared workspace also shares files. Check the source shown above the composer before acting. Use separate provider credentials if access must be enforced.

Bot settings and thread references are saved on the selected server. Other clients with permission to operate its threads can read them. The model receives the selected purpose, notes and source identifiers when you run a request.

## Use the same conversations in another T3 Code app

In the app that hosts the threads, open **Settings → Sharing & access**, select the environment, and choose **Create link**. Choose permissions for what you want to do on the connecting device.

- **View environment** and **Operate tasks** let you read and continue conversations.
- **Read files** lets you browse files and review local changes. Add **Write files** for editing and **Change source control** for commits, pushes, branches, and changes to pull requests and issues.
- **View terminals** shows output from existing terminals. **Use terminals** lets you open a shell and run commands as the account running T3.
- **Control previews** lets you open and control browser previews. **View diagnostics and usage** shows resource and usage data.

The **Read only** preset includes files, diagnostics, and terminal output. **Standard** also lets a trusted device run commands, manage settings and providers, grant or revoke other devices' access, and change relay preferences.

In the other app, open **Settings → Environments → Add environment** and paste the link, or enter the host and one-time code. Each connection shows the original projects and threads while their host is online. To see conversations hosted in both apps, repeat these steps in the opposite direction. Pair each additional environment separately. Leave credentials with their host.

Each browser saves its own list of environments. To see your desktop threads alongside your bots, open **Add environment** in the browser tab that shows **Bots**. Signing in to the other server in a separate tab gives that tab access to its own threads. Importing agent history creates separate entries from past conversations and can duplicate threads you already see through a connection.

If an active thread seems to be missing, open the sidebar and expand **Working** near the bottom. To keep running threads in the main list, turn off **Settings → General → Working section**. To bring back an archived thread, find it in **Settings → Archive** and choose **Unarchive**.

With **Operate tasks**, you can reply in the original conversation even if the other app has no Bots page. The host still supplies that bot's account, purpose and notes on each turn. Manage the bot and its watches in the app that supports them.

To change a connection's permissions, prepare a fresh link with the permissions you need. If you want to retire the old client, revoke it under **Sharing & access** on the host **before** pairing again. Revoking a client can disconnect other sessions that use the same device key, including a newly paired session. Add the same host again in the other app. The original threads stay in place.

To disconnect, remove the environment in the viewing app or revoke the client on the host.

## Review a GitHub Project

Paste a GitHub organization or user project URL. The server needs a signed-in GitHub CLI with access to the project and its repositories. For a classic token, check the `read:project` scope.

Sort by **Review date** or **Recently updated**. The view uses the project's `Start`, `Target`, `Status` and `担当候補` fields when available. Target is a review date. A candidate can differ from the issue's assigned owner. The list includes drafts and reads up to 500 project entries per refresh.

Choose **Review issue** to open a linked thread with the issue URL and dates. The agent is asked to investigate the issue and comments and propose actions. **Open thread** returns to the existing conversation. Drafts and closed issues do not start reviews. The integration reads GitHub and leaves posting and closing to you.

## Schedule a check

In a Gmail or GitHub thread, choose **Schedule a check**, review the prompt and time, and save it. The server must be running. Results continue in the same thread. Manage, pause or delete checks in **Settings → Scheduled tasks**.

For an issue, scheduled checks run on the first check, after a failed check, after updates, and once a day from the day before Target according to the server clock. Closed issues are skipped. For a project-only bot, checks summarize matching open issues in the project thread. Mail checks use the frequency you select. Review suggestions in the thread before taking action.

Archiving a bot skips its scheduled checks. Restore it from **Archived bots** to use it again. Existing conversations keep their original source.
