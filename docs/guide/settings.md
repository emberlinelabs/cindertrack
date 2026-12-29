# Settings

Open them with the wheel at the foot of the list. **Find a setting** knows the usual words, such as "dark mode" or "password". `Cmd K` or `Ctrl K` finds them from anywhere.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/settings-night.webp">
  <img src="../pictures/settings-day.webp" alt="The settings: agents, the pages of the app and those of this computer on the left, and the page How it works with its four levels.">
</picture>

| Page | What stands there |
|---|---|
| One for each agent | Model, effort and permission of new chats, its version, its keys |
| **How it works** | How much is checked, subagents, limits of the plan |
| **Appearance** | Layout, colours, day and night, sizes, language |
| **Chat** | Sending, names of chats, presets, quick commands, chats from outside |
| **Projects** | Tests, what the button of a goal does, new folders, environment |
| **Permissions and tools** | Your rules, and what agents may reach in the app |
| **Keyboard shortcuts** | All keys. Each can be changed |
| **Usage** | What was used, by day, agent and project |
| **The agents' files** | Skills, tool servers, instructions, hooks, plugins of all agents |
| **Devices and people** | Your phone, other computers, people you invite |
| **API and webhooks** | Keys for scripts, and calls to other services |
| **Version and space** | Updates, start at login, log, disk space, report a bug |

## For one project only

Pages that can differ by project have **All projects** at the top. Choose a project there, and what you change holds for it alone. It says so beside each setting, with a way back to what holds for all.

## Bring it up to date

The app says when a new version is out. Press **Update** under **Version and space**, or:

```sh
npx cindertrack update
```

Agents at work go on. If the new version breaks in its first minute, the one before comes back by itself. Later, this brings it back:

```sh
npx cindertrack update --back
```

The desktop app downloads its newer version by itself. Press **Restart to update** there.

The first page also says, once a week at most, when your agents have newer versions. **Update all** under **Version and space** runs the commands that stand there, one after the other. Chats at work keep the old version until they start again.
