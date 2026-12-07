# Kris Kringle: Google Sheets edition

The simple version. No database, hosting or email service to set up. You need a Google account (a free Gmail account is fine) and about 5 minutes.

- **Staff** sign up with a Google Form. They don't need to sign in.
- **You** manage everything from a Google Sheet with a **🎄 Kris Kringle** menu.
- **Emails** go from your own Google account, one per person, each naming only that person's recipient.

This year's defaults are already filled in: sign-ups close at the end of **Wednesday 9 December 2026**, the gift exchange is **Wednesday 16 December 2026**, and the budget is **$25**. You can change any of them in the Settings tab.

---

## Set up (about 5 minutes)

1. Go to [sheets.new](https://sheets.new) to create a blank Google Sheet. Give it a name, like *Kris Kringle 2026*.
2. Click **Extensions → Apps Script**. A code editor opens in a new tab.
3. Delete everything in `Code.gs`, paste in the whole of [`KrisKringle.gs`](KrisKringle.gs), and click **Save** (the disk icon).
4. Go back to the spreadsheet tab and **reload the page**. After a few seconds a **🎄 Kris Kringle** menu appears at the top.
5. Click **🎄 Kris Kringle → 1. Set up (first time)**.
6. Google asks for permission. Choose your account. You'll see *"Google hasn't verified this app"*, which is normal for a script you wrote yourself. Click **Advanced → Go to … (unsafe) → Allow**.
7. Run **1. Set up (first time)** again if it stopped at the permission screen. It creates:
   - the **sign-up form**
   - a **Participants** tab
   - a **Settings** tab
   - a hidden **Draw (secret)** tab

   Then it shows you the sign-up link.
8. Open the link in a private or incognito window to check that staff can fill it in without signing in.

**Optional:** in the **Settings** tab, add a message from the organiser and a reply-to email. Then use **🎄 Kris Kringle → Apply Settings changes to the form**. To change the form's look, open the form editor (linked in the set-up dialog) and use the palette icon.

## Share the link

**🎄 Kris Kringle → Show sign-up link** gives you a short `forms.gle/…` link. Example message for staff:

> **🎄 Kris Kringle 2026: sign up by Wednesday 9 December**
>
> We're doing a Kris Kringle! Sign up here: https://forms.gle/…
>
> Spend up to $25, and add a few gift ideas so your Kris Kringle knows what you'd like. After sign-ups close you'll get an email with the name of the person you're buying for. Gifts are exchanged on **Wednesday 16 December**.

## Run the event

| When | What to do |
|---|---|
| While sign-ups are open | Watch the **Participants** tab fill up. Add, edit or delete rows directly if you need to: anyone you type in is included. Search with Ctrl+F (or ⌘F); export with **File → Download → CSV**. |
| Sign-ups close | Happens automatically at the end of the closing date. Or use **Close sign-ups now**. |
| Make the draw | **Generate Kris Kringle Draw.** Nobody gets themselves, everyone gives one gift and gets one, and odd numbers are fine. You can regenerate it until emails go out. |
| Check | **Send a test email to me** shows exactly what people will get, using a sample name. |
| Send | **Send Kris Kringle Emails.** The **Email status** column turns green (Sent) or red (Failed, with the reason in Notes). From here the draw is locked. |
| If something fails | Fix the email address in the row, then **Retry failed emails**. Or select the person's row and use **Selected person → Resend their email**. The recipient never changes. |
| Backup | Select a row, then **Selected person → Copy their email (to send yourself)**, send it from Outlook, then **Mark their email as sent**. |
| Need to check who has whom | **Show allocations** (and **Hide allocations** afterwards). If you're taking part yourself, don't look! |
| Next year | **Start a new event…** and type `RESET`. Then update **Settings** and use **Apply Settings changes to the form**. |

**🎄 Kris Kringle → Show status** shows:
- the number of participants
- whether sign-ups are open or closed
- the draw status
- emails sent, failed and still to go, plus how many emails your account can still send today.

## How it handles the rules

- **Duplicate sign-ups.** If someone submits again with the same email (any capitalisation), their existing entry is updated rather than added twice. The draw also refuses to run if the Participants tab has duplicate emails or missing details, and tells you which rows to fix.
- **Closed sign-ups.** The form stops accepting responses at the end of the closing date, when you close it, or when you make the draw.
- **The draw.** Everyone is shuffled using random IDs from Google, and any shuffle where someone gets themselves is discarded. That makes every valid allocation equally likely.
- **Locking.** Once any email is sent, or marked as sent, the draw can't be regenerated and sign-ups can't be reopened. Anyone who signs up after that is marked **Not in draw**. **Start a new event** is the only way to unlock.
- **No double runs.** A lock stops two people, or two clicks, from drawing or sending at the same time.
- **Privacy.** Staff can only fill in the form: they can't see responses unless you share the spreadsheet with them. Keep the spreadsheet shared with organisers only. Each email contains one recipient.

## Limits

- Google lets a script send to **100 people a day from a free Gmail account**, or 1,500 from a Google Workspace work account. If you run out, the script sends as many as it can and tells you to run **Send Kris Kringle Emails** again the next day. It won't send anyone a second copy.
- Emails come **from your Google account** with the sender name in Settings (default "Kris Kringle"). Set a **Reply-to email** in Settings if you'd rather replies went to your work inbox. Send yourself a test first, then check with one or two colleagues that it didn't land in their junk folder.

## Troubleshooting

| Problem | Fix |
|---|---|
| No 🎄 Kris Kringle menu | Reload the spreadsheet tab. Menus only appear after the script is saved. |
| "Authorisation required" or the permission screen keeps coming back | Run **1. Set up (first time)** again and finish the Advanced → Allow steps. |
| The form asks staff to sign in | Open the form editor → **Settings → Responses**, and turn off "Restrict to users in your organisation" (Workspace accounts). Also check **Publish → Responders** is set to "Anyone with the link". |
| Sign-ups aren't appearing in Participants | Run **1. Set up (first time)** again. It reinstalls the trigger that copies responses across. Raw answers are always in the *Form responses 1* tab. |
| "The draw is out of date" | Someone was added to or removed from Participants after the draw. Before emails go out, generate the draw again. After, undo the change (Edit → Undo or File → Version history). |
