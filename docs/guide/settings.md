# Settings

Open them with the wheel at the foot of the list. **Find a setting** knows usual words, such as "dark mode", and Enter opens what it marked.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/settings-night.webp">
  <img src="../pictures/settings-day.webp" alt="The settings: agents, the pages of the app and those of this computer on the left, and the page Workflow with its levels.">
</picture>

| Page | What stands there |
|---|---|
| One for each agent | Model, effort and permission of new chats, its account, models and version |
| **Workflow** | How much is checked, your own workflows, subagents, limits |
| **Appearance** | Light and dark, text size, language, colours, style, layout, subagents |
| **Notifications** | Whether this device gets them, what they are about, a sound |
| **Chat** | Sending, names of chats, archive, presets, quick commands, keyboard shortcuts |
| **Projects** | Each project with its tests, landing, worktrees and environment |
| **Permissions and tools** | Your rules, and what agents may reach in the app |
| **Usage** | What was used, by day, agent and project |
| **Skills and MCP** | Skills, MCP servers, instructions, hooks, plugins of all agents |
| **Devices and people** | Your phone, other computers, people you invite |
| **API and webhooks** | Keys for scripts, and calls to other services |
| **System** | Updates, start at login, log, disk space, your data folder, report a bug |

What few people change is under **Advanced**.

## Change the account of an agent

On the page of the agent press **Sign out…**, then **Sign in** with the other account. Both hold in your terminal too.

Antigravity, Claude and Codex take [several](../details.md#several-accounts-with-antigravity): press **Add…** beside **Account**. Choose there or beside the models.

## For one project only

Some pages have **All projects** at the top. Choose one there, and what you change holds for it alone. The arrow beside a setting brings back what holds for all.

Under **Skills and MCP** your own files stand there too, and hold for all projects.

## Bring it up to date

Press **Update** in the card that comes up, or under **System**, where **Check now** asks. Or:

```sh
npx cindertrack update
```

Agents at work go on. If the new version breaks in its first minute, the one before comes back by itself. Later, this brings it back:

```sh
npx cindertrack update --back
```

The desktop app downloads it; then press **Restart to update**.

The first page also says, once a week at most, when your agents have newer versions. **Update all** under **System** runs the commands that stand there. Chats at work keep the old version until they start again.

## Back up your data

**System**, **Space** shows the folder with your chats, settings and keys. Run `npx cindertrack stop --all`, copy it all, and keep the copy safe.
