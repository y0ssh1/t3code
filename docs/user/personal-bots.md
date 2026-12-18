# Personal bots

Open **Bots** from the sidebar or use **Open bots** in the command palette. Select the server that has your connections, then choose **New bot**. Give the bot a name and a purpose.

Select a bot to see Slack and Gmail requests together under **Needs attention**, newest first. Open the source link to check the original. While the watch is running, a request moves to **Handled** when the bot sees one of these actions.

- In Slack, you react with an emoji on the linked message or reply in its thread after that message.
- In Gmail, the watched mailbox sends a reply after the request. In a shared mailbox, a teammate’s sent reply counts too.

Gmail replies in the original thread count automatically. In a different thread, T3 checks that you wrote to the original sender or the notification’s designated reply address. It looks for a direct reference to the original email, or a response that matches a single open request by case number or a specific subject. Writing to the same person about something else leaves the request open.

For UNIIINC, T3 can confirm a reply from Gmail notifications alone. Keep both the company inbox and the team member’s inbox under active Gmail watches on the same server and Codex connection. Separate bots are fine. The member’s inbox must receive a copy of the original request and a later notification from the company named in the original greeting. T3 checks the UNIIINC conversation ID, sender, message and time, even when Gmail puts the notifications in separate threads. It compares these locally without passing mail between bots.

If Gmail can’t confirm a reply, you can also let T3 check the chat. On the desktop running the Gmail watch, open **Bot details → Activity → Sign in to UNIIINC** and use the account that received the request. Opening a chat can mark it read in UNIIINC. Choose **Disconnect** to stop opening chats and clear that mailbox’s separate login. A proposal or another incoming message before the reply can leave a request open. For other services without a sent email, mark the notification handled yourself.

Reading a message or saving a draft leaves the request open. These checks run even with **Manual only** and use no AI reviews. A new request in the same conversation can appear again.

You can also choose the circle next to a request to mark it handled. Choose **Handled → Reopen** to bring it back. Earlier replies won’t close it again. Slack doesn’t report when you added a reaction, so a reopened post stays open until you reply again or mark it handled yourself.

Choose **Start thread** to see what the agent will receive. Add an optional note, such as “Draft a reply for Friday’s meeting.” T3 quotes the finding and links to its sources below your note. Leave the note blank to ask for a review and suggested next steps. Confirm with **Start thread** or press Command+Enter on Mac or Ctrl+Enter on Windows and Linux.

You can choose a GPT model on the watch’s Codex connection and change permissions before starting. New threads from findings default to **Full access** when available. **Open thread** returns to the conversation without sending the request again. If the finding changes, **Continue thread** sends the update to that conversation. Existing threads keep their model and permissions.

Open **Bot details** to see the same settings you chose when creating the bot. Use **Add account** or **Add channel** to select more sources. Use the × next to an address or channel to remove it, then choose **Save changes**. **Cancel** leaves the settings as they were.

**Activity** shows watch status, usage, review history, boards and recent conversations. Use **Actions** beside Gmail or Slack to pause, resume or run a review. Automatic reviews and **Review now with AI** use each watch’s own model.

**Ask bot** opens a separate thread with the bot’s context. Nothing runs until you send a message. For a one-time check, open **Bot details → Activity** and choose **Check mail once** or **Check project once**.

To keep the app in English and get reviews in Japanese, set `"botReviewLanguage": "ja"` in `<t3-home>/userdata/settings.json` on the server that runs the bots. This applies to new Gmail, Slack and project findings and follow-ups, including those from existing watches. It leaves previous findings, source text and public Slack replies unchanged. Remove the setting to use the language saved with each watch.

## Keep requests separate

- For email, choose **Add account** and select the mailboxes you want to review together. If you use multiple local Codex connections, choose one first. The picker reads connected account names and addresses without opening mail or starting a model turn. You can also choose **Enter manually** and paste comma-separated addresses.
- **Check mail once** asks for new information and suggested follow-ups grouped by mailbox. Keep unrelated work in separate bots.
- Under **Bot memory**, save only the terms, preferences and criteria that apply to every request for this bot. T3 includes the current notes with each turn. It does not copy mail or replies into these notes. Keep secrets out of them.
- Choose a separate folder or reuse a project's workspace. The workspace stays fixed after creation. You can join or leave [boards](#work-from-a-github-project) at any time.

The selected addresses guide the model. It retains access to its connected tools, other accounts and any shared provider memory. A shared workspace also shares files. Check the sources shown above the composer before acting. Use separate provider credentials if access must be enforced.

Bot settings and thread references are saved on the selected server. Other clients with permission to operate its threads can read them. The model receives the selected purpose, notes and source identifiers when you run a request.

## Watch selected Gmail accounts

Creating a bot leaves its inbox idle. Choose **Bot details → Activity → Watch Gmail**, check just the accounts to watch and select **Start watching**. This is separate from starting a thread or scheduling a check. Keep the Personal server running and connected. Use an existing local Codex connection with a current CLI and no global `AGENTS.md` or `AGENTS.override.md` in its Codex home.

- New mail is checked about once a minute without a model. T3 skips common verification codes, promotions, social updates and outgoing messages. Detection starts when you turn the watch on. The bot will not read another mailbox if the selected connection disappears.
- Urgent requests take priority. Other mail waits about ten minutes to form a batch. Each review sends up to 12 short previews from **one** mailbox, the bot's purpose and notes, and any previous finding about the same conversation to the review model. The reviewer has no tools and cannot send mail or change read status.
- The bot uses the mailbox address, available profile name and short From, To and Cc headers to work out who should respond. A copy of a request to someone else normally needs no action. A request addressed to you by name can still appear when you're on Cc. For shared inboxes or aliases, add the names and responsibilities you want the bot to recognize in **Bot memory**.
- Choose **Manual only** or a shared budget of 6, 12 or 24 automatic attempts per bot in a rolling 24 hours. At most four run per hour. **Review now with AI** checks one waiting batch outside that budget. A full queue waits for space.
- **Start thread** uses the mailbox that supplied the finding. **Mark handled** and **Reopen** affect only the finding.

Expand **Watched accounts** in **Bot details** to change which addresses an existing watch checks. Added accounts start with new messages when you save. Uncheck an address to keep it available to the bot without monitoring it. The watch keeps its review count, queued messages and history for the accounts you keep. Removing an address also removes its linked Drive access. Existing T3 conversations do not automatically gain the new mailboxes.

The server keeps pending message IDs and recent findings, including subjects and references. A pause clears waiting mail. Resuming starts from that point. **Actions → Stop watching** or confirming removal of the last watched account clears the queue, findings and review history. Your mail and T3 threads remain. Archiving pauses this watch and restoring leaves it paused.

### Check what the bot reviewed

In **Bots**, choose your Gmail bot, open **Bot details → Activity**, then choose **Review history** or **Waiting for review**. You can open up to 12 waiting messages in Gmail and see the last 20 batches, including manual checks, retries and messages that produced no suggestion. Choose **Refresh** to see a review that finished while the history was open. A missing suggestion only means the model returned no finding for that message. It does not explain why.

The server keeps 90 days of local history for each watch, including message IDs, times, decisions and actions such as marking a finding handled. **Save inputs for backtesting** is on by default, including for existing Gmail watches. For each successful AI review, the server saves the prompt and structured response in a separate file. These can include senders and recipients, subjects, email and document excerpts, the bot's purpose and notes, and previous findings. Anyone with file access on that server may be able to read them.

Turn off **Save inputs for backtesting** to keep only the decision history for future reviews. This choice persists across restarts. Existing records expire on the same 90-day schedule, including while paused. **Stop watching** deletes the watch's history and saved inputs. Earlier reviews cannot be reconstructed from the token counter.

For analysis, look in `<t3-home>/userdata/gmail-history/<watch-id>/` on the server. Each UTC day has separate files for detections and user actions (`events`), decisions (`reviews`) and optional saved inputs (`replay`). Each line is one JSON record. Within a replay record, use each decision's `index` to find the message in the decoded `prompt` and any matching suggestions in `alerts`. Check the original suggestions against the mail before using them to score a new policy.

## Read Gemini meeting notes linked from email

Connect Google Drive in the same Codex account you use for Gmail. For each additional mailbox, open **Google Drive → Connect another account** in Codex and sign in with the matching Google address. You can reuse these connections across bots. Personal does not need a separate Google OAuth app.

Open **Bots → your bot → Bot details → Context for new threads** and choose **Edit** next to **Google Drive**. For a board bot without Gmail, open **Boards → Bots**, start a project watch with the mailboxes you want, then choose **Google Drive** on that watch. Choose **Refresh accounts** if you just added a connection.

Each inbox starts with Drive off. Pick **Gemini notes only** for Google meeting notifications or **All linked Docs** to include other Google Docs linked in messages. Choose **Save**. If a connection changes, select it again. The bot skips unavailable documents and never tries another account. These settings only control Personal’s linked document reader. Your existing Codex permissions stay the same.

A Gmail watch checks links when it reviews new mail. A project watch looks for notes and document links in recent email, prioritizing meeting notifications. It checks up to six likely messages per selected inbox. The reader handles up to two direct Google Docs or Drive links per message. It skips attachments, other file types and links that require a redirect. A forwarded meeting notification may need **All linked Docs**.

The review model receives short excerpts, with decisions and next steps given priority. A finding can include links to both the original email and the document. For an older message, choose **Ask bot** and identify the mailbox and message. Choosing **Off** stops future reads through this feature. Existing findings and conversations remain.

## Let a bot check back later

On desktop or web, choose an automatic review limit for a Gmail, Slack or project watch. A review can flag something now, plan a follow-up or skip it. For example, if a supplier promises tracking details by 4 PM, the bot can wait until then to check the conversation. Waiting uses no model calls. The watch keeps looking for new information, so a new message or a changed project decision can prompt an earlier review.

For Slack and Gmail, open **Bot details → Activity**. **Planned follow-ups** shows the local time, reason and source. **Cancel follow-up** removes that check and leaves the watch running. Only findings under **Needs attention** count toward the badge. The watch never starts a T3 thread or posts a reply. Choose **Start thread** to take it further.

Before a follow-up, the server checks the source again. For Gmail this requires access to the latest message in the original thread. The connector may return its body, but only headers and a short preview go to the model. A newer message supersedes the old check. For Slack, an answer from you can clear the check without a model call. If you included T3 conversations, the watch needs a connected client with fresh excerpts.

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

On desktop or web, open **Bots**, select the server that will stay awake, select a bot and choose **Bot details → Activity → Add to Slack**. You need permission to operate tasks and manage providers on this server. Each bot gets a separate Slack app with its own name, tokens and conversation history. Use the same server from your other devices to manage that app.

### Connect a workspace once

1. Choose **Create setup app**. In Slack, select your workspace and create **T3 Personal Setup** with the prefilled settings.
2. Open **OAuth & Permissions**, install the setup app to the workspace and choose **Allow**. If your workspace requires an administrator, wait for approval.
3. Copy the **User OAuth Token** into the password field in Personal and select **Connect workspace**. Keep the token out of chat and bot instructions.

This setup app can manage and install apps. It has no chat permissions. Personal stores the token in the selected server’s local secret store. **Forget setup access** removes that token without stopping existing bots. Reconnect with the setup app’s token to install another bot. Slack must allow [managed installation](https://docs.slack.dev/app-management/add-to-slack/getting-started/) in the workspace.

### Set up each bot

Choose the workspace and app name. Give the bot directions that everyone in the channel can see, and select a local Codex model. Choose **Create and install**. If Slack requires approval, select **Request approval** and then **Retry installation** after approval. This reuses the same app.

Invite the new app to a channel and mention it. By default anyone can follow up in that thread. Slack grants access to messages in public and private channels the app joins. Only mentions and follow-ups in active threads go to the model. To require a mention every time and omit the channel history permissions, clear the checkbox before installation.

Replies post automatically in the original Slack thread. The server uses Slack Socket Mode and runs the model only for incoming requests. Leave the server awake. Messages sent while it is offline may be missed. [Watching Slack](#watch-slack-for-requests) is a separate, read-only feature with its own review limits.

### Keep personal work separate

Team replies use the instructions you entered for Slack and recent messages from that app’s thread. Personal bot notes, Gmail, project files and connected tools stay out of the reply. Choose an existing local Codex account with a current CLI. Global `AGENTS.md` or `AGENTS.override.md` files in its Codex home block team replies because the CLI can include their contents.

Open **Bot details → Activity → Slack app → Recent Slack threads → Review privately** to take a conversation into T3. This copies recent messages into an ordinary T3 thread for that bot, visible to clients with access to the server’s threads. Opening the same conversation again reuses the active thread. Private work never posts back automatically.

**Pause** stops replies until you choose **Resume**. Archiving also stops the app. **Disconnect** removes the bot’s credentials and recent Slack history from this server. Existing T3 threads and Slack messages remain. To revoke access in Slack, open **App settings** and uninstall the app there.

## Watch Slack for requests

On desktop or web, open **Bots → your bot → Bot details**. Next to **Slack**, choose **Channels**, **Mentions of me** or **Direct messages**. Use a local Codex installation with Slack connected. This watch reads Slack. Use [Add to Slack](#invite-a-bot-to-slack) if you want the bot to reply in a workspace.

For channels, choose **Add channel**, search by name or ID and check each channel you want. A lock marks a private channel. Select **Done** to see your selection. You can also use **Enter manually** to paste channel links or IDs separated by commas or line breaks. Duplicate links to the same channel count once.

Expand **Review settings** to choose a model and a review limit. Describe what matters and what to ignore in **Purpose** and **Bot memory**. Saving starts the watch. The bot can flag requests even if nobody mentions you. All selected channels share one review limit.

You can add or remove channels in the same form. The bot keeps requests from channels you keep on the same connection. New channels start with new messages. Changing connections or switching between channels, mentions and direct messages clears the previous Slack queue and findings. Choose **Off** or remove all channels and save to stop watching Slack. Gmail, board membership and existing T3 conversations stay in place.

While the server is awake, the bot usually checks Slack about once a minute. It checks channels in small groups, so larger selections can take longer. If a channel becomes unavailable, the bot shows its name and retries while continuing to check the others. Searches use your Slack connection without running a model. The bot skips your own messages, bot posts, requests you already answered or reacted to and simple acknowledgements. It also revisits one open conversation per pass to catch reactions and replies that didn’t appear in search. With several open requests, it can take a few passes for a reaction to show up in **Handled**.

### Control model usage

- **Automatic AI reviews** sets a limit per bot of 6, 12 or 24 attempts in a rolling 24 hours. The default is 12. At most four automatic reviews run in any hour. Failed attempts count. Pausing, changing limits and restarting leave the count intact.
- DMs, mentions, replies to open mentions and messages with common urgency cues take priority. Priority reviews wait at least five minutes after the last review. Other messages are grouped for about 15 minutes. Each batch covers up to 16 conversations from the same bot.
- Choose **Manual only** to collect messages without running the model in the background. Expand **Waiting for review** to open the next batch’s Slack links directly. **Review now with AI** runs one batch outside the automatic limit. Even a manual review skips the model if nothing needs review.
- The bot keeps references to waiting posts on your server. It checks the original conversation again before reviewing a deferred post, so you can answer it yourself. The model receives excerpts, related replies, your bot’s purpose and notes, and any previous suggestion. The token count sums input (including cached input) and output reported by Codex for this bot’s automatic and manual reviews over the past 24 hours. Separate investigations have their own usage.
- Once the limit is reached, candidates wait for capacity. At 96 waiting conversations, new searches stop until a batch clears space. The bot then catches up from the last search. Search indexing, sleep, provider limits and retries can delay checks. **Pause** and archiving stop checks. Resuming clears unreviewed candidates and starts from new messages. Existing suggestions and threads remain.

**Needs attention** lists suggested actions with links to the source. The server keeps up to 40 suggestions per bot, prioritizing pending ones, along with message identifiers for deduplication. A badge shows pending requests. Background desktop alerts depend on your notification settings and system permissions.

A new suggestion for the same Slack thread updates the existing entry. Choose **Continue thread** to review the update in the same T3 conversation. **Mark handled** stops following an unmentioned exchange. You can reopen an entry. These actions do not post to Slack or mark messages read there.

## Work from a GitHub Project

Choose **Boards** in the sidebar or **Open boards** in the command palette. Select the server you want to use. Choose **Add board** and paste a GitHub organization or user project URL. Links to different views of the same project open the same board. The server needs a signed-in GitHub CLI with access to the project and its repositories.

You can use a board on your own. Projects previously connected to bots appear here too, even if the bot was archived. **Board settings** lets you rename or archive the board in Personal. Restore it from **Archived boards**. These changes leave the project on GitHub as it was.

Choose a tab to open a saved GitHub view. Pasting a link to a specific project view in **Add board** takes you to that tab. T3 shows the table, board or roadmap with the filter, grouping, sort and visible fields available from GitHub. It loads up to 500 project items per refresh, including drafts. Desktop and web remember the last tab you selected on that device.

Open the active tab’s menu and choose **Duplicate view**. Name the copy, then use **View** to change the layout, filter, groups, sort or fields. **New view** starts with an empty filter. Copies belong to the T3 server, so other devices and participating bots can use them. The original GitHub view stays intact. All tabs show the same underlying items. Deleting a copy only removes that view.

Enter a GitHub filter like `is:open no:parent-issue` and press Enter. To narrow the result further, use the filter menu to search the loaded items, choose an epic or show items that need attention. In a conversation, ask the bot to read the board by view name.

- On a roadmap, **Date fields** lets you choose dates or iterations for each end of the bar. By default T3 uses **Start** and **Target** when available. An item with just one date appears on that day. Undated items stay in their group. Choose **All dates** to fit the schedule on screen or **Today** to return to the current week.
- Hover over a title in the table or roadmap to preview the task and its project fields. Open it to see the summary, the next unchecked task and the latest comment. Choose **Description** for the full issue or draft, or **Comments** to read the discussion, newest first. A candidate from **担当候補** can differ from the assignee on GitHub.
- Open an issue and choose **My thread → New thread** to start working on it. The issue link is in your draft. Send the message when you’re ready. To ask a participating bot to investigate an open issue right away, select it and choose **Review issue**. Return to either conversation from **Linked threads**.
- With permission to edit the project and make source control changes, drag a card between columns or choose a status on the card. Check the change and choose **Update GitHub**. This updates the project field for everyone. It leaves the issue open or closed as before.

On mobile, open **PRs** or **Pulls** and choose **Boards** from the title menu. Swipe across the view names to switch between GitHub views and T3 copies. Mobile uses grouped cards so you can read the selected fields on a small screen. Tap a card for more fields, its description and comments. Manage views, boards and bots on desktop or web.

## Let bots review a board

Open the board and choose **Bots → Add** beside each bot you want to include. A bot can participate in several boards. Adding it gives it access to that board. To have it check for changes, select the bot and choose **Watch project**. Choose sources, a review model and a limit, then select **Start watching**. Each bot has its own watch on each board.

You can check review dates alone or add context. Choose up to four T3 projects. Check the server name when projects have the same name. You can include up to eight Gmail accounts and optionally the bot’s unresolved Slack requests. To include Slack, select the same provider account the bot uses for Slack. Keep the Personal server running. If you selected T3 projects, keep the app or browser tab where you started the watch connected to their servers. You can leave the board. That client shares short excerpts from up to six recent conversations per project. **Waiting for T3** means the bot needs a fresh snapshot from that client.

The bot compares open issues with the selected sources. For email it checks up to 50 recent messages from the last 14 days per selected mailbox, including sent mail. It looks for issue links, numbers and matching terms. A decision in T3, a new message or an approaching review date can prompt a suggestion even if nobody edited the board. It can miss information outside those excerpts.

Reviews use issue details and relevant excerpts from at most one mailbox at a time. The default is six automatic reviews per watch per 24 hours, with up to four per hour. An unchanged comparison skips automatic review unless a planned follow-up is due. **Review now with AI** requests one extra batch.

Filter by **Needs attention** and open an issue to see suggestions from participating bots and check their sources. **Start thread** lets you add a note before a T3 agent reviews the suggestion. The watch itself never edits GitHub, sends mail or starts a conversation. **Mark handled** and **Reopen** update the same suggestion on the board and in the bot's watch across connected devices.

Choose **Pause** or **Resume** to control a watch. Removing a bot from a board pauses its watch there. To change sources, choose **Stop watching** and select them again. Stopping clears that watch and its findings. Existing conversations remain.

## Schedule a check

In a Gmail or GitHub thread, choose **Schedule a check**, review the prompt and time, and save it. The server must be running. Results continue in the same thread. Manage, pause or delete checks in **Settings → Scheduled tasks**. Manage Slack watches directly in **Bots**.

For an issue, scheduled checks run on the first check, after a failed check, after updates, and once a day from the day before Target according to the server clock. Closed issues are skipped. For a project-only bot, checks summarize matching open issues in the project thread. Mail checks use the frequency you select. Review suggestions in the thread before taking action.

Choose **Bot details → Activity → Archive bot** to remove it from the list and skip its scheduled checks. Restore it from **Archived bots** to use it again. Existing conversations keep their original source.
