# Gmail and Tasks for Mira (5 minutes, once)

You already made a Google Cloud project and an OAuth Client ID for the calendar. Use the **same project**.

## 1. Switch on two more APIs
1. Open https://console.cloud.google.com and pick your Aura project (top bar).
2. **APIs & Services > Library**.
3. Search **Gmail API** > **Enable**.
4. Search **Google Tasks API** > **Enable** (only if you want tasks).

## 2. Allow the permissions
1. **APIs & Services > OAuth consent screen** (newer console: **Google Auth Platform > Data Access**).
2. **Add or remove scopes**, tick these, save:
   - `.../auth/gmail.readonly` (read mail)
   - `.../auth/gmail.compose` (only for saving reply drafts)
   - `.../auth/tasks` (only for tasks)
3. Make sure your own Gmail address is listed under **Test users**.

## 3. In Aura
1. Settings > Connections: switch on **Let Mira read my Gmail** (and drafts / Tasks if you want them).
2. Tap **Reconnect Google (new permissions)**. Google shows a warning that the app isn't verified: that is your own app, tap **Advanced > Go to Aura**, and allow.
3. Tap **Test connections**. You want: `Gmail: working (your address; …)`.
4. Settings > Proactive Mira: switch on **Mira speaks up by herself**, then **Have her check now**.

## What she can and cannot do
- Reads sender, subject and a preview; opens a full email only when you tap **Read it** or ask her to reply.
- Saves reply drafts into Gmail. **She never sends.** (Google has no "drafts only" permission, so the permission is broader than what she does; the app contains no send call.)
- Email text goes only to Gemini, never to backup brains, and stays out of the chat history the brains see.
- Proactive checks run **only while Aura is open** on the phone (iOS does not let web apps run in the background). Max 4 interruptions per hour, none during quiet hours.
- While the app is in Google's "Testing" mode, Google may ask you to approve again about once a week; she shows a "Sign in to Google" button when that happens.

## Things to say
- "Check my email" / "Any new email from Budi?" / "Summarize my inbox"
- "Reply to the email from Budi saying Friday works"
- "Email anna@example.com asking for the invoice"
- "What are my tasks?" / "Add task: send the deck tomorrow"
