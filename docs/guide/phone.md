# On your phone

Read along, answer questions, allow commands and approve goals from your phone. The agents stay on your computer, so it has to be on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../pictures/phone-list-night.webp">
  <img src="../pictures/phone-list-day.webp" alt="The list of chats on a phone: those that wait for a decision first, then those that run.">
</picture>

## Connect it

There are three ways. Take the first if you can.

### Over Tailscale

[Tailscale](https://tailscale.com) is a private network of your own. It works from anywhere, is encrypted, and brings notifications to the phone.

1. Install Tailscale on the computer and on the phone, and sign in to the same account on both.
2. On the computer open **Settings**, **Devices and people**, and press **Open it for the phone**.
3. Press **Show a code for another device** and scan it with the camera of the phone.

A code works once and for a few minutes. The same from a terminal:

```sh
npx cindertrack pair
```

### From anywhere, without Tailscale on the phone

The computer still needs Tailscale, 1.72 or newer. Its address is then open to the internet, so CinderTrack asks you about each new device.

1. Under **Settings**, **Devices and people**, press **Open it to the internet**.
2. Show a code as above, and scan it.
3. The phone shows two words. If the question on your computer has the same, press **Let it in**.

### On the same Wi-Fi

Nothing to install, but it works only near the computer, without notifications and without encryption. Open it only where you trust everybody.

1. On the computer open **Settings**, **Devices and people**, and press **Open it in this Wi-Fi**.
2. Press **Show the code for this Wi-Fi** and scan it with the camera of the phone, which has to be in the same Wi-Fi.

In every other network it stays closed. If the router gives your computer another address one day, scan a new code.

[SECURITY.md](../../SECURITY.md#the-way-in-from-anywhere) says what strangers could do on each way.

## Get notifications

On an iPhone, open the page in Safari, tap Share, then Add to Home Screen, and open it from there: only then does iOS allow notifications. The app then offers them. What they are about you choose under **Settings**, **Notifications**.

## Keep the computer reachable

- Under **Settings**, **System**, switch on **Start when I sign in to the computer**.
- **Computer stays awake** on that page keeps it from falling asleep while agents work. A laptop with a closed lid still sleeps.

## A phone that is lost

On the computer, open **Settings**, **Devices and people**, and sign that device out. It takes effect at once.
