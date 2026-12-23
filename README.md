# simplyPomo

A personal Pomodoro timer for Vercel. A single access key opens the app and unlocks your shared history across devices. Upstash Redis stores the history.

## Deploy from GitHub

1. Push this folder to a GitHub repository. Import that repository in Vercel as a new project. Use the repository root and the **Other** framework preset. The included `vercel.json` builds the site and publishes the history function. [Vercel's Git setup](https://vercel.com/docs/git)
2. Connect a dedicated **Upstash Redis** database to the Vercel project with no custom prefix. Under **Production** environment variables, check for either `KV_REST_API_URL` and `KV_REST_API_TOKEN` (Vercel's integration), or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (manual setup). Use the HTTPS REST URL and the read/write token. [Upstash's Vercel setup](https://upstash.com/docs/redis/howto/vercelintegration)
3. Generate your personal access key and save it in your password manager:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Add that value as the **Production** environment variable `SIMPLYPOMO_ACCESS_KEY`. Keep the key and the Redis token out of GitHub. Deploy or redeploy after setting the variables. [Vercel environment variables](https://vercel.com/docs/environment-variables)
4. Open the production URL on both devices. Enter the same access key on both. Use **Lock** to clear the key from the current tab. The browser retains its local copy of the history, so use a browser profile you control.

Completed sessions, habits, edits, and deletions sync. The active timer and settings remain on each device. Once unlocked, the app can queue changes through a connection interruption and retry while it is open.

## Bring your existing sessions over

1. Run the updated local copy on the PC with `npm.cmd start`. Open the same address and browser profile you previously used for simplyPomo.
2. Choose **Progress → Back up history**.
3. Unlock the hosted app and choose **Progress → Import history**. Select that JSON file. Once the app says **History synced**, the sessions will appear on your laptop as well. Restoring the same backup again skips existing sessions.

## Run locally

A personal Pomodoro timer and logbook that runs locally in your browser.

1. Open a terminal in this folder with Node.js installed.
2. Run `npm start` (or `npm.cmd start` in PowerShell if script execution is disabled).
3. Open [http://127.0.0.1:4173](http://127.0.0.1:4173) and keep the terminal open while using the app.

Start a focus session from **Today**, or use **Log session** to enter one manually. A completed focus session starts the break automatically. After the break, press **Start focus** when ready.

A chime plays when a focus session or break ends. It lasts 5 seconds by default, and clicking anywhere in the app stops it early. Change the length (1 to 60 seconds) or turn it off in **Settings**.

The **Logbook** shows daily bars for Week and Month, and daily dots for 6 months.

**Habits** uses the same chart, opening on Week. Each day starts empty: write in the habits you did that day, and each one adds to that day's bar. Names you have used before are suggested as you type. Click a bar to see, add to, or edit that day's habits. Changing or removing an entry affects only that day. Habits sync with your history.

Type a new label or pick a saved one when you start, log, or edit a session. Labels are saved for reuse.

**Progress** lets you import a CSV with `Created,Category,Description,Amount,Duration` columns, back up or restore your history, and export it as CSV. CSV import uses the local date of each timestamp, treats Duration as minutes per Pomodoro, and skips duplicates when you import the same file again. Category becomes the label, with Description used as the label when Category is blank.

Your browser keeps a local copy of your history. Settings and the active timer stay on their original device. The app can reconcile elapsed timers when reopened, but it cannot play a sound while the page is closed.

## Existing Google Drive setups

1. Sign in to Google Drive for desktop with the same account on both computers. Create a dedicated folder such as `My Drive\simplyPomo`. If you stream My Drive, mark this folder **Available offline** on both machines and keep Drive for desktop running. A mirrored folder is already available offline. [Google's offline setup guide](https://support.google.com/drive/answer/16631477?hl=en)
2. On each computer, open PowerShell in its simplyPomo project folder. Save the **absolute path** to the existing Drive folder on that computer. Replace the example path with the one shown in File Explorer:

   ```powershell
   Set-Content -LiteralPath .simplypomo-sync -Value 'G:\My Drive\simplyPomo' -Encoding utf8
   ```

3. Restart simplyPomo with `npm.cmd start`. On the PC, open it at the same address in the same browser profile you already use. This copies your existing sessions to the chosen folder while keeping the local history. Open simplyPomo on the laptop after Google Drive finishes syncing. The two computers can use different local folder paths as long as they point to the same folder in My Drive.

simplyPomo picks up changes while open or when you return to its tab. **History saved to sync folder** confirms the app has written locally. Google Drive's status tells you whether files have reached the cloud. If the folder is unavailable, new changes stay in the browser and are retried automatically. Keep the browser open until they are saved to the folder, and let Drive finish syncing before shutting down.

Completed sessions, edits, and deletions sync. When the same session is edited on both computers, the newer change wins, so keep both system clocks set automatically. Deleting a session removes it from both apps. Older versions of that entry remain in the Drive folder's change history. Active timers and settings stay local. Existing sessions and their labels and descriptions will be stored in Google Drive once sync is enabled. Remove the local `.simplypomo-sync` configuration and restart to turn folder sync off.

`npm test` exercises the access gate, history API, and backup migration. `npm run build` creates the hosted assets in `dist/`.

