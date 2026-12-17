# Personal bots

Open **Bots** from the sidebar or use **Open bots** in the command palette. Select the server that has your connections, then choose **New bot**. Give the bot a name and a purpose. Choose **Bot context** to inspect its sources, workspace, purpose and memory. **Ask bot** opens a T3 thread with this context. Nothing runs until you send a message. **Check mail once** and **Check project once** open a thread and run one check.

## Keep requests separate

- For email, choose **Gmail accounts** and select the mailboxes you want to review together. If you use multiple local Codex connections, choose one first. The picker reads connected account names and addresses without opening mail or starting a model turn. You can also choose **Enter manually** and paste comma-separated addresses.
- **Check mail once** asks for new information and suggested follow-ups grouped by mailbox. Keep unrelated work in separate bots.
- Under **Bot context**, save only the terms, preferences and criteria that apply to every request for this bot. T3 includes the current notes with each turn. It does not copy mail or replies into these notes. Keep secrets out of them.
- Choose a separate folder or reuse a project's workspace. The folder, accounts and GitHub Project stay fixed. To use another source, create a new bot.

The selected addresses guide the model. It retains access to its connected tools, other accounts and any shared provider memory. A shared workspace also shares files. Check the sources shown above the composer before acting. Use separate provider credentials if access must be enforced.

Bot settings and thread references are saved on the selected server. Other clients with permission to operate its threads can read them. The model receives the selected purpose, notes and source identifiers when you run a request.

## Watch selected Gmail accounts

Creating a bot leaves its inbox idle. Choose **Watch Gmail**, check just the accounts to watch and select **Start watching**. This is separate from starting a thread or scheduling a check. Keep the Personal server running and connected. Use an existing local Codex connection with a current CLI and no global `AGENTS.md` or `AGENTS.override.md` in its Codex home.

- New mail is checked about once a minute without a model. T3 skips common verification codes, promotions, social updates and outgoing messages. Detection starts when you turn the watch on. The bot will not read another mailbox if the selected connection disappears.
- Urgent requests take priority. Other mail waits about ten minutes to form a batch. Each review sends up to 12 short previews from **one** mailbox, the bot's purpose and notes, and any previous finding about the same conversation to the review model. The reviewer has no tools and cannot send mail or change read status.
- Choose **Manual only** or a shared budget of 6, 12 or 24 automatic attempts per bot in a rolling 24 hours. At most four run per hour. **Review now with AI** checks one waiting batch outside that budget. A full queue waits for space.
- **Investigate in a thread** opens a private T3 conversation for that finding. The thread uses the mailbox that supplied it. **Mark handled** and **Reopen** affect just the finding. Check the original before taking action.

The server keeps pending message IDs and recent findings, including subjects and references. A pause clears waiting mail. Resuming starts from that point. **Stop watching** clears the watch and its findings while retaining your threads. Start again to choose a different set of sources. Archiving pauses this watch and restoring leaves it paused.

## Read Gemini meeting notes linked from email

Connect Google Drive in the same Codex account you use for Gmail. For each additional mailbox, open **Google Drive → Connect another account** in Codex and sign in with the matching Google address. You can reuse these connections across bots. Personal does not need a separate Google OAuth app.

On desktop or web, choose **Bots → your bot → Google Drive**. For a project bot without its own inboxes, start a project watch with the mailboxes you want first. Its Drive settings belong to that watch. Choose **Refresh accounts** if you just added a connection.

Each inbox starts with Drive off. Pick **Gemini notes only** for Google meeting notifications or **All linked Docs** to include other Google Docs linked in messages. Choose **Save**. If a connection changes, select it again. The bot skips unavailable documents and never tries another account. These settings only control Personal’s linked document reader. Your existing Codex permissions stay the same.

A Gmail watch checks links when it reviews new mail. A project watch looks for notes and document links in recent email, prioritizing meeting notifications. It checks up to six likely messages per selected inbox. The reader handles up to two direct Google Docs or Drive links per message. It skips attachments, other file types and links that require a redirect. A forwarded meeting notification may need **All linked Docs**.

The review model receives short excerpts, with decisions and next steps given priority. A finding can include links to both the original email and the document. For an older message, choose **Ask bot** and identify the mailbox and message. Choosing **Off** stops future reads through this feature. Existing findings and conversations remain.

## Let a bot check back later

On desktop or web, choose an automatic review limit for a Gmail, Slack or project watch. A review can flag something now, plan a follow-up or skip it. For example, if a supplier promises tracking details by 4 PM, the bot can wait until then to check the conversation. Waiting uses no model calls. The watch keeps looking for new information, so a new message or a changed project decision can prompt an earlier review.

**Planned follow-ups** shows the local time, reason and source. **Cancel follow-up** removes that check and leaves the watch running. Only findings under **Needs attention** count toward the badge. The watch never starts a T3 thread or posts a reply. Choose **Investigate in a thread** to take it further.

Before a follow-up, the server checks the source again. For Gmail this requires access to the latest message in the original thread. The connector may return its body, but only headers and a short preview go to the model. A newer message supersedes the old check. For Slack, an answer from you can clear the check without a model call. Project checks still require a connected client with fresh T3 excerpts.

The server saves up to 24 plans per watch across restarts. A first check can be 15 minutes to 14 days away. The same evidence can lead to one further wait of at least an hour. Automatic reviews share the watch’s hourly and daily limits, so checks may run later if the server sleeps or the limit is reached. **Manual only** disables planning. Pausing, archiving or stopping clears planned checks.

## Create a bot from a conversation

Start a thread on the Personal server that has your connections. If your agent supports T3's built-in MCP tools, you can ask it to set up a bot in plain language.

> Create a bot named Orders for orders@example.com and invoices@example.com. Its job is to flag missing receipts. Leave it idle until I ask for a check.

The agent can look up connected addresses, create the bot, list bots, and archive or restore one by name. Open **Bots** on the same server to check the sources and start a request. The list shown to the agent omits other bots' addresses, notes and threads. Looking up connected Gmail accounts separately puts the available addresses and labels in the setup conversation.

The host of the thread determines which tools are available. Opening a thread hosted on the standard server in Personal leaves it on the standard server. External MCP clients cannot call the bot tools.

Ask for one Slack bot to watch several channels by name, such as “Watch #orders and #invoices together in one bot called Orders, with manual reviews only.” Creating a Slack watch starts monitoring immediately. Watches created in chat default to **Manual only**. You can request automatic reviews with a limit of 6, 12 or 24 attempts per 24 hours. Archiving a bot keeps its threads and stops monitoring. Restoring it can resume monitoring.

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

## Invite a bot to Slack

On desktop or web, open **Bots**, select the server that will stay awake, select a bot and choose **Add to Slack**. You need permission to operate tasks and manage providers on this server. Each bot gets a separate Slack app with its own name, tokens and conversation history. Use the same server from your other devices to manage that app.

### Connect a workspace once

1. Choose **Create setup app**. In Slack, select your workspace and create **T3 Personal Setup** with the prefilled settings.
2. Open **OAuth & Permissions**, install the setup app to the workspace and choose **Allow**. If your workspace requires an administrator, wait for approval.
3. Copy the **User OAuth Token** into the password field in Personal and select **Connect workspace**. Keep the token out of chat and bot instructions.

This setup app can manage and install apps. It has no chat permissions. Personal stores the token in the selected server’s local secret store. **Forget setup access** removes that token without stopping existing bots. Reconnect with the setup app’s token to install another bot. Slack must allow [managed installation](https://docs.slack.dev/app-management/add-to-slack/getting-started/) in the workspace.

### Set up each bot

Choose the workspace and app name. Give the bot directions that everyone in the channel can see, and select a local Codex model. Choose **Create and install**. If Slack requires approval, select **Request approval** and then **Retry installation** after approval. This reuses the same app.

Invite the new app to a channel and mention it. By default anyone can follow up in that thread. Slack grants access to messages in public and private channels the app joins. Only mentions and follow-ups in active threads go to the model. To require a mention every time and omit the channel history permissions, clear the checkbox before installation.

Replies post automatically in the original Slack thread. The server uses Slack Socket Mode and runs the model only for incoming requests. Leave the server awake. Messages sent while it is offline may be missed. **Watch Slack** is a separate, read-only feature with its own review limits.

### Keep personal work separate

Team replies use the instructions you entered for Slack and recent messages from that app’s thread. Personal bot notes, Gmail, project files and connected tools stay out of the reply. Choose an existing local Codex account with a current CLI. Global `AGENTS.md` or `AGENTS.override.md` files in its Codex home block team replies because the CLI can include their contents.

Open **Slack app → Recent Slack threads → Review privately** to take a conversation into T3. This copies recent messages into an ordinary T3 thread for that bot, visible to clients with access to the server’s threads. Opening the same conversation again reuses the active thread. Private work never posts back automatically.

**Pause** stops replies until you choose **Resume**. Archiving also stops the app. **Disconnect** removes the bot’s credentials and recent Slack history from this server. Existing T3 threads and Slack messages remain. To revoke access in Slack, open **App settings** and uninstall the app there.

## Watch Slack for requests

On desktop or web, choose **Bots → Watch Slack**. Use a local Codex installation with Slack already connected. Under **Watch for**, choose mentions, direct messages or **Channels**.

For a channel watch, choose **Choose channels**, search by name or ID, and check each channel you want to include. A lock marks a private channel. Select **Done** to see your selection. You can also use **Enter manually** to paste channel links or IDs separated by commas or line breaks. Duplicate links to the same channel count once.

Describe what matters and what to ignore, choose the model and automatic review limit, then select **Start watching**. The bot can flag requests even if nobody mentions you. All selected channels share one inbox and one review limit. To change the set, create another watch and pause or archive the previous one.

While the server is awake, the bot usually checks Slack about once a minute. It checks channels in small groups, so larger selections can take longer. If a channel becomes unavailable, the bot shows its name and retries while continuing to check the others. Searches use your Slack connection without running a model. The bot skips your own messages, bot posts, requests you already answered and simple acknowledgements. For pending mentions it checks one conversation per pass for replies that do not mention you again.

### Control model usage

- **Automatic AI reviews** sets a limit per bot of 6, 12 or 24 attempts in a rolling 24 hours. The **Watch Slack** form defaults to 12. At most four automatic reviews run in any hour. Failed attempts count. Pausing, changing limits and restarting leave the count intact.
- DMs, mentions, replies to open mentions and messages with common urgency cues take priority. Priority reviews wait at least five minutes after the last review. Other messages are grouped for about 15 minutes. Each batch covers up to 16 conversations from the same bot.
- Choose **Manual only** to collect messages without running the model in the background. Expand **Waiting for review** to open the next batch’s Slack links directly. **Review now with AI** runs one batch outside the automatic limit. Even a manual review skips the model if nothing needs review.
- The bot keeps references to waiting posts on your server. It checks the original conversation again before reviewing a deferred post, so you can answer it yourself. The model receives excerpts, related replies, your bot’s purpose and notes, and any previous suggestion. The token count sums input (including cached input) and output reported by Codex for this bot’s automatic and manual reviews over the past 24 hours. Separate investigations have their own usage.
- Once the limit is reached, candidates wait for capacity. At 96 waiting conversations, new searches stop until a batch clears space. The bot then catches up from the last search. Search indexing, sleep, provider limits and retries can delay checks. **Pause** and archiving stop checks. Resuming clears unreviewed candidates and starts from new messages. Existing suggestions and threads remain.

**Needs attention** lists suggested actions with links to the source. The server keeps up to 40 suggestions per bot, prioritizing pending ones, along with message identifiers for deduplication. A badge shows pending requests. Background desktop alerts depend on your notification settings and system permissions.

**Investigate in a thread** starts an ordinary T3 conversation with the Slack link. A new suggestion for the same Slack thread updates the existing entry and can be investigated in the same T3 conversation. **Mark handled** stops following an unmentioned exchange. You can reopen an entry. These actions do not post to Slack or mark messages read there.

## Review a GitHub Project

Paste a GitHub organization or user project URL. The server needs a signed-in GitHub CLI with access to the project and its repositories. For a classic token, check the `read:project` scope.

Sort by **Review date** or **Recently updated**. The view uses the project's `Start`, `Target`, `Status` and `担当候補` fields when available. Target is a review date. A candidate can differ from the issue's assigned owner. The list includes drafts and reads up to 500 project entries per refresh.

Choose **Review issue** to open a linked thread with the issue URL and dates. The agent is asked to investigate the issue and comments and propose actions. **Open thread** returns to the existing conversation. Drafts and closed issues do not start reviews. The integration reads GitHub and leaves posting and closing to you.

## Compare a GitHub Project with T3 and email

On desktop or web, open a bot with a GitHub Project and choose **Watch project**. Select one to four T3 projects. Check the server name when projects have the same name. You can include up to eight Gmail accounts or leave all of them unchecked. Choose the review model and limit, then **Start watching**.

Keep the Personal server running and the app or browser tab where you started the watch connected to every selected server. You can leave the Bots page. That client shares short excerpts from up to six recent conversations per project with the bot server. **Waiting for T3** means the bot needs a fresh snapshot from that client before it can continue.

The bot checks open issues against those conversations and up to 50 recent messages from the last 14 days per selected mailbox, including sent mail. It looks for issue links, numbers and matching terms. A new decision in T3, a changed email or an approaching review date can prompt a suggestion even if nobody edited the board. It can miss a decision outside those excerpts.

Reviews use issue details and relevant excerpts from T3 and at most one mailbox at a time. The default is six automatic reviews per 24 hours, with up to four per hour. An unchanged comparison skips automatic review unless a planned follow-up is due. **Review now with AI** requests one extra batch.

Open the sources under a suggestion to check what changed. **Investigate in a thread** hands the question to a T3 agent. The watch itself never edits GitHub, sends mail or starts a conversation. **Mark handled** and **Reopen** change the suggestion in Personal only. You can **Pause** and **Resume** a watch. To change sources, choose **Stop watching** and select them again. Stopping clears the watch and its findings. Existing conversations remain.

## Schedule a check

In a Gmail or GitHub thread, choose **Schedule a check**, review the prompt and time, and save it. The server must be running. Results continue in the same thread. Manage, pause or delete checks in **Settings → Scheduled tasks**. Manage Slack watches directly in **Bots**.

For an issue, scheduled checks run on the first check, after a failed check, after updates, and once a day from the day before Target according to the server clock. Closed issues are skipped. For a project-only bot, checks summarize matching open issues in the project thread. Mail checks use the frequency you select. Review suggestions in the thread before taking action.

Choose **Bot context → Archive bot** to remove it from the list and skip its scheduled checks. Restore it from **Archived bots** to use it again. Existing conversations keep their original source.
