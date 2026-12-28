<p align="center">
<img width="506" height="82" alt="Image" src="https://github.com/user-attachments/assets/3e56ec29-2d5c-4845-9c80-35ced932a246" /><br>
   <a href="https://github.com/netplexflix/Plex-Wrapped-for-Tautulli/releases"><img alt="GitHub Release" src="https://img.shields.io/github/v/release/netplexflix/Plex-Wrapped-for-Tautulli?style=plastic"></a>
   <a href="https://hub.docker.com/repository/docker/netplexflix/pwft"><img alt="Docker Pulls" src="https://img.shields.io/docker/pulls/netplexflix/pwft?style=plastic"></a>
   <a href="https://discord.gg/VBNUJd7tx3"><img alt="Discord" src="https://img.shields.io/discord/1329439972796928041?style=plastic&label=Discord"></a>
</p> 
<br><br>

A year-in-review wrapped report for your Plex server (Movies and TV Shows), powered by Tautulli data. Self hosted with Docker.<br>
Beautiful, animated/dynamic statistics and fun facts. With exportable slides for social media sharing.<br>
Customizable with several themes, own logo, title, etc.

<img src="https://github.com/user-attachments/assets/6eb01ee8-c0ba-45c2-90be-f999184a668a" width="15%"></img> <img src="https://github.com/user-attachments/assets/a2b30372-c4bd-439e-8dd0-45b45f370b55" width="15%"></img> <img src="https://github.com/user-attachments/assets/df383ceb-0f11-4639-92d0-9de40ef96272" width="15%"></img> <img src="https://github.com/user-attachments/assets/6ca9787a-2b33-4625-b9fc-44ec1adce211" width="15%"></img>
<img src="https://github.com/user-attachments/assets/53461778-9be1-4b8a-a1d0-e915c9e810a9" width="15%"></img><br>
<img src="https://github.com/user-attachments/assets/a7573bf9-0c51-4df5-9336-6e6efd030a26" width="15%"></img> <img src="https://github.com/user-attachments/assets/70340edf-6444-45c0-a0dd-4a1c682d49e5" width="15%"></img> <img src="https://github.com/user-attachments/assets/4c330b50-5e07-4bd0-b875-8ebfa8896369" width="15%"></img> <img src="https://github.com/user-attachments/assets/35327d50-3bb7-465b-9ed6-3566fd7f8fba" width="15%"></img> <img src="https://github.com/user-attachments/assets/4db2179c-0c29-4658-904c-fb4588b1de43" width="15%"></img>

Example of what it looks like on mobile:<br>
<img src="https://github.com/user-attachments/assets/31ba5ac0-735e-4706-860b-ac57c6329121" width="25%"></img>


### Prerequisites
- Docker and Docker Compose installed
- A running Tautulli instance

### Quick Start
1. Download the `docker-compose.yml` file from this repository
2. Pull the latest image:
```bash
docker-compose pull
```

3. Start the container:
```bash
docker-compose up -d
```

## Configuration
### Tautulli Connection

1. Access the app at `http://localhost:2025`.
2. Open the Admin Panel and set your Admin password
3. Enter your Tautulli `IP:PORT` and API Key (Find this in Tautulli → Settings → Web Interface → API Key)

### Multiple Plex Servers
Have more than one Plex server? Click `Add another Tautulli server` in the `Connection` tab and connect the Tautulli of each server. The stats of all servers are combined into one report. Viewers are matched by their Plex account, so someone who watches on several servers is counted once.

### Access Modes

Choose how visitors reach their stats in the Admin Panel (`Settings` tab):

- **Regular:** Anyone with the link can pick any user from a dropdown.
- **Discreet Mode:** Replaces the user dropdown with a username input field. Users need to enter their exact username (NOT 'Friendly name').
  - **Password Protect Users:** Generates a password for each user (see the `Users` tab). Users need their password to see their stats.
- **Plex Login:** Visitors sign in with their Plex account. Only accounts with access to your Plex server(s) can sign in, and they only see their own stats. The server owner can view everyone's stats.

**Allow 'All Users' Stats** (Discreet Mode and Plex Login): lets visitors switch between their own stats and everyone's combined stats. In Discreet Mode the "All Users" report also loads when visiting the site.

### Personal Links
Give each user their own link (e.g. `https://wrapped.example.com/u/<personal-code>`) that opens their stats right away, without a username, password or sign-in. Works in every access mode; people without a link can still sign in as usual.

1. Enable `Personal Links` in the `Settings` tab of the Admin Panel (off by default).
2. Set the **Public Address** to the address your users open, such as your reverse proxy. When left empty, links use the address the Admin Panel is open on.
3. Go to the `Users` tab and click `Copy link` next to a user.

- A link only gives access to that user's own stats, plus "All Users" if you allow that.
- **Reset** a link to replace it with a new one, or use the switch to turn it off. Either way, whoever used the link is signed out immediately. Turning it on again restores the same link.

> [!NOTE]
> Anyone who has a link can use it, so treat it like a password. In Regular Mode a link opens on that user's stats, but like every visitor they can still pick any other user.

### Customization
<img width="1800" height="337" alt="Image" src="https://github.com/user-attachments/assets/1c62a848-e901-434d-9777-ccdfa3033af3" />

- **Theme:** Default, Plex Gold, Midnight Frost, VHS Rewind and Rental Night.
- **Custom Logo:** Upload your custom logo to be used in reports and export slides. You can adjust the size with the slider.
- **Custom Title:** Use a custom title instead of "Plex Wrapped".
- **Installable App:** Set the name and icon the app gets when visitors install it (see below).
- **Background Music:** Visitors can play a song with the speaker button in the corner. Upload your own song (MP3, M4A, AAC, OGG, WAV or FLAC, up to 20MB) or use the default Christmas song. Optionally have it **Start Unmuted**.
- **Unwrap Sound:** The sound played when visitors unwrap their top movie and show. (Gift or VHS box, depending on the theme). Upload your own sound, or use the default.

### Optional Settings

- **Normalize Tautulli Anomalies:** Fixes duration anomalies found in Tautulli history by capping watch times to actual runtime. On by default for new installs.
> [!NOTE]
> When not closed correctly, sessions in Tautulli can keep 'counting', resulting in sometimes days or weeks worth of 'watch history' for a single session.
> This option detects such anomalies and normalizes the session durations to the runtime of the item that was watched.
> To check if you have such anomalies you can check your history tab in Tautulli and sort by duration and look for unrealistically high values:
> 
> <img width="1916" height="316" alt="image" src="https://github.com/user-attachments/assets/6fe10045-d270-42f7-8c7a-cd76ac585f4b" />
- **Streaming Locations:** Will show a globe of where streaming sessions originated from. Click on a location to see its most recent sessions: the admin and the Plex server owner see who watched and when, and viewers who are signed in see the dates in their own report. Everyone else only sees the number of streams per city.
- **Show Leaderboard:** Will show a user leaderboard in the "All Users" web report.
- **Show Viewer Ranking:** Tells viewers in the top half how their watch time ranks on your server (e.g. "You watched more than 82% of viewers on this server"). Viewers in the bottom half don't see a ranking.
- **Default Year:** Reports open by default on the previous year until this date (December 1st by default), then on the current year. Visitors can always pick another year from the settings.



## Install as an App
Plex Wrapped can be installed as a Progressive Web App (PWA) on phones, tablets and computers, so it opens from the home screen like a regular app.

- **Android / Chrome / Edge:** use the browser's *Install app* option, or `Settings` → `Install app` in the report.
- **iPhone / iPad:** tap *Share*, then *Add to Home Screen*.
- In the Admin Panel (`Settings` tab → `Installable App`) you can set the **App Name** (defaults to the title) and upload an **App Icon**. The icon is resized automatically; a square image of at least 512×512 works best.

> [!NOTE]
> Browsers only offer to install sites served over HTTPS, so put Plex Wrapped behind a reverse proxy with a certificate. (e.g. [Caddy](https://caddyserver.com/))

## Stats Cache
The server keeps a local copy of your Tautulli history, together with item metadata and streaming locations, in the `/data` folder. Reports are computed from this cache, so they load in seconds.
The first start after connecting Tautulli builds the cache. Caching the metadata of every title you ever watched can take longer on large servers. You can check the progress in the Cache tab.
Caches are automatically updated nightly.

## Access Log
- Visits are logged by the signed-in user's name (Plex Login, Discreet Mode with passwords, or a personal link). In Regular Mode visitors don't sign in, so the name is whose stats were opened.
- Repeat visits within 30 minutes are counted once, and the newest 500 visits are kept.

## Export Slides
In the Admin Panel you can export individual user reports.<br>

- `Full Image` exports one long report with all stats.
- `Story Slides` exports nine 9:16 slides for social media reels.
- You can select multiple users at a time.
- Users will see an `Export Slides` button at the bottom of the web version of their wrapped report to quickly export their own slides.

### ⚠️ **Do you Need Help or have Feedback?**
- Join the [Discord](https://discord.gg/VBNUJd7tx3).
 
---  
### ❤️ Support the Project
If you like this project, please ⭐ star the repository and share it with the community!

<br/>

[!["Buy Me A Coffee"](https://github.com/user-attachments/assets/5c30b977-2d31-4266-830e-b8c993996ce7)](https://www.buymeacoffee.com/neekokeen)