# On your phone

Read along, answer questions, allow commands and approve goals from your phone. The agents stay on your computer, so it has to be on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/phone-list-night.webp">
  <img src="../pictures/phone-list-day.webp" alt="The list of chats on a phone: those that wait for a decision first, then those that run.">
</picture>

## Connect it

A phone reaches your computer over [Tailscale](https://tailscale.com), a private network of your own.

1. Install Tailscale on the computer and on the phone, and sign in to the same account on both.
2. On the computer open **Settings**, **Devices and people**, and press **Open it for the phone**.
3. Press **Show a code for another device** and scan it with the camera of the phone.

A code works once and for a few minutes. The same from a terminal:

```sh
npx cindertrack pair
```

## Have it ring

On an iPhone, open the page in Safari, tap Share, then Add to Home Screen, and open it from there: only then does iOS allow rings. The app then offers them. What rings, and for which chats, you choose on the same page of the settings.

## Keep the computer reachable

- Under **Settings**, **Version and space**, switch on **Start when I sign in to the computer**.
- **Computer stays awake** on that page keeps it from falling asleep while agents work. A laptop with a closed lid still sleeps.

## A phone that is lost

On the computer, open **Settings**, **Devices and people**, and sign that device out. It takes effect at once.
