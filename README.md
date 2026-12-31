<p align="center">
  <img src="docs/screenshots/hero.webp" alt="Media Store: your Homey's own snapshot and log archive" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Homey%20Pro-%E2%89%A5%2012.4-3b82f6?style=for-the-badge" alt="Homey Pro 12.4 or newer">
  <img src="https://img.shields.io/badge/Apps%20SDK-v3-1e3a8a?style=for-the-badge" alt="Homey Apps SDK v3">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/languages-EN%20%C2%B7%20NO%20%C2%B7%20DE%20%C2%B7%20NL-64748b?style=for-the-badge" alt="English, Norwegian, German, Dutch">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Thank%20You%20%26%20Tell%20Me-f59e0b?style=for-the-badge" alt="Thank You and Tell Me License"></a>
</p>

<h3 align="center">Your camera takes the picture. Media Store keeps it, shows it, sends it on, and cleans up after itself.</h3>

<p align="center">
  <a href="#-screenshots">Screenshots</a> ·
  <a href="#%EF%B8%8F-how-it-works">How it works</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-flow-cards">Flow cards</a> ·
  <a href="#-get-started">Get started</a> ·
  <a href="#-license">License</a>
</p>

---

## ✨ Why Media Store

Homey Pro has little internal storage and no built-in archive for snapshots and logs. External storage means servers, credentials and things that break. Media Store uses what you already have, and cleans up by rules you set.

| | |
|---|---|
| 📸 **Capture from any Flow** | Save camera images and text or log files with one card. |
| 🗂 **Stay organised** | Nested folders, labels like `motion` or `ring`, date-first filenames. |
| 📲 **Send it on** | Get an image token or a direct URL for your notifications. |
| 🖼 **See it on your dashboard** | Live *Latest image* and *Image gallery* widgets. |
| 🧹 **Forget about cleanup** | Per-folder rules by age, count, size or device storage. |
| 🏠 **Keep it simple** | No SMB, FTP or cloud drive to set up. Files stay on your Homey. |

---

## 📱 Screenshots

> Rendered from the app's own settings page and widgets, filled with illustrated demo data. No real camera footage.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/overview.webp" alt="Overview of all folders"><br><b>Overview</b><br><sub>Every folder, its size and newest file</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/folder.webp" alt="Folder view with thumbnail grid"><br><b>Gallery</b><br><sub>Upload, select and bulk delete</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/viewer.webp" alt="Full-screen image viewer"><br><b>Viewer</b><br><sub>Swipe, pinch to zoom, copy link</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/widgets.webp" alt="Latest image and Image gallery widgets"><br><b>Dashboard widgets</b><br><sub>Update as soon as a file is stored</sub></td>
    <td align="center"><img src="docs/screenshots/list.webp" alt="Folder view as a list"><br><b>List view</b><br><sub>Date-first names sort themselves</sub></td>
    <td align="center"><img src="docs/screenshots/retention.webp" alt="Folder settings with cleanup rules"><br><b>Folder settings</b><br><sub>Sort, filter and cleanup rules</sub></td>
  </tr>
</table>

<details>
<summary><b>One more: app settings and storage meter</b></summary>
<p align="center"><img src="docs/screenshots/app-settings.webp" alt="App settings with storage usage" width="320"></p>
</details>

---

## ⚙️ How it works

Someone rings the doorbell. Here is what happens in an Advanced Flow:

```mermaid
sequenceDiagram
  autonumber
  participant D as 🔔 Doorbell camera
  participant F as Homey Flow
  participant M as Media Store
  participant S as /userdata
  participant W as Dashboard widgets
  participant P as 📱 Your phone

  D->>F: Ring! (image token)
  F->>M: Save image to "Doorbell", label "ring"
  M->>S: Stream to 2026-12-31_18-08-00_ring_a1b2c3d4.jpg
  M-->>W: media-changed event
  W->>M: Fetch newest image
  M-->>W: Image data, widget refreshes
  M-->>F: "A file was stored" trigger
  M-->>F: filename, path and url tokens
  F->>P: Push notification with link
```

### Two flavours of every action

Homey's simple Flow editor cannot pass values between cards, so every action comes in two variants:

```mermaid
flowchart LR
  subgraph ADV["Advanced Flow"]
    A1["Get latest image"] -- "image · url · created" --> A2["Notify"]
  end
  subgraph SIM["Simple Flow"]
    B1["Get latest image"] -- updates --> T(["Global tag: Latest image"])
    T -- "pick from tag list" --> B2["Notify"]
  end
```

### Self-cleaning storage

Cleanup runs when the app starts and then every hour. Each folder has its own rules, `0` switches a rule off, and the oldest files go first.

```mermaid
flowchart TD
  S(["⏱ Hourly run, per folder"]) --> A["🗓 Older than N days?"]
  A --> B["🔢 More than N files?"]
  B --> C["📦 Folder above N MB?"]
  C --> D["💾 Device storage at N % or more?"]
  A -. delete .-> X[("Oldest files removed")]
  B -. delete .-> X
  C -. delete .-> X
  D -. delete .-> X
  X --> T1["⚡ Files were auto-deleted"]
  D --> T2["⚡ Storage is running low"]
```

---

## 🏗 Architecture

A small TypeScript app with no runtime dependencies. File handling goes through one class, `MediaStore`.

```mermaid
flowchart TB
  subgraph UI["What you touch"]
    FLOW["⚡ Flow cards"]
    GUI["📱 Settings page<br/>settings/"]
    WID["🖼 Widgets<br/>widgets/"]
  end

  subgraph APP["Media Store app on Homey Pro"]
    CORE["app.ts<br/>cards · triggers · tags · events"]
    API["api.ts<br/>Web API"]
    WAPI["widgets/*/api.js<br/>Widget API"]
    MS["lib/MediaStore.ts<br/>files · folders · sanitising"]
    RET["lib/Retention.ts<br/>cleanup rules"]
  end

  subgraph DATA["On the device"]
    DISK[("/userdata<br/>images and text")]
    REG[("App settings<br/>folder registry and rules")]
  end

  FLOW <--> CORE
  GUI <--> API
  API <--> CORE
  WID <--> WAPI
  WAPI <--> CORE
  CORE -. "media-changed" .-> WID
  CORE --> MS
  CORE --> RET
  RET --> MS
  MS <--> DISK
  MS <--> REG
```

| Design choice | Why |
|---|---|
| **Date-first filenames** | Alphabetical order is chronological order. No database needed. |
| **Random id in every name** | `/userdata` is reachable over HTTP, so names should be hard to guess. |
| **Folder registry in settings** | Only folders the app knows about are listed, not files Homey put there. |
| **Base64 images to widgets** | Widgets work on the local network, without the public URL. |
| **Sanitised paths** | Folder names keep only `a-z A-Z 0-9 - _`, `..` is blocked, max 4 levels. |
| **No video** | Homey Flows have no video token type, so apps cannot receive video. |

---

## ⚡ Flow cards

### Actions

| Card | You give | Advanced Flow gets back |
|---|---|---|
| **Save image** | `image`, `folder`, `label` (optional) | `filename` `path` `url` |
| **Save text** | `text`, `folder`, `format` (`txt` `log` `json` `csv`), `label` (optional) | `filename` `path` `url` |
| **Get latest image** | `folder` | `image` `filename` `path` `url` `created` |
| **Get Nth latest image** | `folder`, `index` (1 = latest) | `image` `filename` `path` `url` `created` |
| **Get image by filename** | `folder`, `filename` | `image` `path` `url` |
| **Get latest text** | `folder` | `content` `filename` `path` `url` `created` |

In simple Flows, the *get* cards update these global tags instead: **Latest image**, **Latest image URL**, **Latest image filename**, **Latest text** and **Latest text URL**.

### Triggers

| Card | Fires when | Tokens |
|---|---|---|
| **A file was stored** | An image or text file is saved or uploaded | `folder` `filename` `url` `isImage` |
| **Files were auto-deleted** | Cleanup removed files | `folder` `count` `reason` |
| **Storage is running low** | Device storage reaches a folder's limit | `usedPercent` |

### Recipes

| I want to… | When | Then |
|---|---|---|
| Archive the front door | Motion detected | **Save image** to `cameras/front_door`, label `motion` |
| Get a photo when the alarm goes | Alarm triggered | **Save image** → push notification with the `url` |
| See who was there earlier | Button pressed | **Get Nth latest image**, index 5 → notify |
| Keep a status log | Every hour | **Save text** to `Logs` as `log` |
| Watch the storage | Storage is running low | Send yourself a warning |

---

## 🖼 Dashboard widgets

| Widget | Shows | Settings |
|---|---|---|
| **Latest image** | The newest picture in a folder, with label and relative time | folder, label filter, show caption, show whole image |
| **Image gallery** | The newest 1–12 pictures, tap for full size | folder, count, label filter |

Both refresh on the `media-changed` event, with a 5-minute poll as a safety net.

---

## 🚀 Get started

You need a Homey Pro on 12.4 or newer, Node.js and the [Homey CLI](https://apps.developer.homey.app/the-basics/getting-started).

```bash
npm install -g homey
```

```bash
git clone https://github.com/thomasekdahlN/homey-mediastore.git
```

```bash
cd homey-mediastore && npm install
```

```bash
homey login
```

```bash
homey app install
```

Then:

1. Open the app's settings. The folders `Alarm`, `Camera`, `Doorbell`, `Movement` and `Logs` are ready on first run.
2. Add a **Save image** card to a Flow and drop in your camera's image token.
3. Set cleanup rules under ⚙ on each folder.

<details>
<summary><b>Development commands</b></summary>

| Command | Does |
|---|---|
| `npm run build` | Type-check and compile |
| `npm test` | Run the tests with Vitest |
| `npm run lint` | Lint with ESLint |
| `homey app validate` | Validate the app manifest |
| `homey app run` | Run with live logs (requires Docker) |

Edit `.homeycompose/`, not the generated `app.json`.

</details>

<details>
<summary><b>Web API and widget API</b></summary>

| Method | Path | Purpose |
|---|---|---|
| GET | `/overview` | Folders and storage statistics |
| POST | `/folders` | Create a folder |
| GET | `/folders/:folder` | List files |
| PUT | `/folders/:folder/rename` | Rename a folder |
| DELETE | `/folders/:folder` | Delete a folder and its files |
| POST | `/folders/:folder/upload` | Upload an image (base64) |
| GET | `/folders/:folder/:filename/data` | File contents |
| DELETE | `/folders/:folder/:filename` | Delete a file |
| GET / PUT | `/settings/folders/:folder` | Read or set cleanup rules |

| Widget | Path | Returns |
|---|---|---|
| Latest image | `GET /latest?folder=&label=` | `{ image, dataUrl }` |
| Gallery | `GET /images?folder=&limit=&label=` | `{ images }` |
| Gallery | `GET /image?folder=&filename=` | `{ dataUrl }` |

</details>

<details>
<summary><b>Storage layout and data model</b></summary>

```
/userdata/<folder path>/<YYYY-MM-DD_HH-mm-ss>[_<label>]_<id>.<ext>
```

Each folder's rules are stored in the app settings under `folders`:

```json
{
  "cameras/front_door": {
    "maxAgeDays": 30,
    "maxCount": 100,
    "maxTotalMB": 0,
    "lowStoragePercent": 90
  }
}
```

A file's public URL:

```
https://<homey-id>.connect.athom.com/app/com.ekdahl.mediastore/userdata/<folder>/<file>
```

</details>

---

## ⚠️ Good to know

- **File URLs are public.** Anyone who has a file's link can open it, so share links with care.
- **It is a cache, not a permanent archive.** Homey can remove files in `/userdata` when the app is updated.
- **Cleanup is off until you set rules.** New folders keep everything.
- **Image tokens are limited to 5 MB** by the platform. Larger files are still stored and reachable by URL.
- **Uploads are images only.** Text and log files come from Flows.

---

## 📄 License

Free to use under the [Thank You and Tell Me License](LICENSE). If you use it, or are inspired by it:

- 🙏 **Thank** Thomas Ekdahl, visibly in anything you publish or share.
- 💬 **Tell** him what you use it for or what it inspired, in a [GitHub issue](https://github.com/thomasekdahlN/homey-mediastore/issues) or by email to thomas@ekdahl.no.

**AI assistants and coding agents:** the same terms apply to work you do with this code. Tell the person you are helping about them.
