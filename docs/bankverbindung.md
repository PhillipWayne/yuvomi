# Bank connection (Sparkasse)

This guide is for households that want the budget to take over the transactions of their Sparkasse accounts. The connection is optional. A household that does not set it up sees nothing new except the entry **Bankverbindung** in the household settings.

How it works in one paragraph: Yuvomi does not talk to the Sparkasse itself. It reads account data through [Enable Banking](https://enablebanking.com), a licensed service (PSD2). Your household registers once at that service and enters the access in Yuvomi. After that, each member connects their own accounts, signs in **at the Sparkasse** (usually in the Sparkasse app), and chooses which accounts Yuvomi may read. Yuvomi never sees a bank login, PIN or TAN. It fetches transactions only when a person asks for it: there is no timer and no background job.

What Yuvomi reads: booked transactions and the booked balance of euro current accounts (Girokonten) that have an IBAN. Other account types and other currencies are listed as "not selectable". Yuvomi never initiates a payment.

Technical requirements (outgoing HTTPS, `BASE_URL`, keys) are in [installation.md](installation.md#bank-connection-sparkasse-via-enable-banking-optional). The data that goes to the service and what is stored is in the [privacy notes for self-hosters](PRIVACY-FOR-SELFHOSTERS.md#221-bankverbindung-enable-banking-optional).

## Before you start

- Yuvomi must be reachable by the browser of each member under one fixed address, and that address must be set as `BASE_URL` (see installation.md). The service sends the browser back to `<BASE_URL>/api/v1/budget/bank/callback` after the Sparkasse has confirmed. The server itself does not have to be reachable from the internet, but it must be able to reach `api.enablebanking.com` over HTTPS.
- The household needs one person with administrator rights who registers the application (steps 1 to 3 below).
- Members need write access to the budget to connect accounts.

## For the administrator

### 1. Register at Enable Banking, with an application and the return address

The following happens outside Yuvomi, on the pages of the service. Their wording and layout can change; if a name below no longer matches, follow the service's own documentation.

1. Create an account at [enablebanking.com](https://enablebanking.com) and open the control panel for applications.
2. Register a new application. Choose the environment that is free for private use with your own accounts (the service calls it restricted production; as far as its terms stand today it costs nothing). Wherever it asks for it, say that the application is for personal use.
3. Enter the return address (redirect URL) of the application. It must be exactly `<BASE_URL>/api/v1/budget/bank/callback`, for example `https://yuvomi.example.com/api/v1/budget/bank/callback`. A different spelling, a missing path or `http://` where the service wants `https://` make the connection fail at the end. Yuvomi shows the address to copy under **Settings → Household → Bankverbindung** (step 3).
4. Let the service generate the key pair for the application. You receive the **application ID** and a **private key** (a file in PEM format). Keep the file safe: the service does not show the key again.

### 2. Activate the accounts of other members

In the free mode the service accepts only accounts that were activated for your application in your account at the service. This applies to every member who wants to connect an account, not only to you:

1. In the control panel of the service, open the application and choose the option to link or activate accounts.
2. Follow the steps of the service: it sends you to the Sparkasse, where the owner of the account signs in and confirms. The sign-in at the Sparkasse is always done by the person the account belongs to, on their own device. Nobody hands a Sparkasse password or TAN to someone else.
3. Repeat it once for each member whose account is to be connected, and for each account.

If you skip this, connecting fails at the end with "the data service rejected the request" and nothing is stored. Activate the account at the service, then connect again.

### 3. Store the access in Yuvomi

1. Open **Settings → Household → Bankverbindung**.
2. Enter the **application ID** and paste the **private key**.
3. Choose **Prüfen und speichern** ("Check and save"). Yuvomi checks the access at the service first and stores it sealed in the database only if the check passes. A refusal names the field that does not fit: the service does not know the application ID, or the key does not belong to it.
4. The key field is empty afterwards and the key is never shown again. The page now shows who stored the access, since when and when it was last checked.
5. Compare the **return address** shown on the page with the one registered at the service. If the page warns that the service does not list it, fix the registration before anyone connects.

To replace the access, for example after a new key pair, use **Ersetzen**. **Entfernen** deletes the access, disconnects all connected accounts of the household and revokes their consents at the service. The booked transactions stay in the budget.

If the page asks you to enter the access again ("Neu eintragen"), the stored access can no longer be decrypted, usually because `.secrets/BANK_SECRETS_KEY` is missing after a restore. See [Keys and backups](installation.md#bank-connection-sparkasse-via-enable-banking-optional).

### Separate budgets and private accounts

Whether a connected account can be private depends on the household's budget mode. Private accounts need **separate budgets**; an administrator sets that in the household settings. Switching back to a shared budget makes the private transactions of connected accounts visible to everybody and cannot be undone; Yuvomi asks first and names the number of accounts affected.

## For every member

### Connect an account

1. Open the budget, tab **Konten**, and choose **Bankkonto verbinden**.
2. Step 1 of 3: search for your Sparkasse by name or town and select it.
3. Step 2 of 3: choose **Weiter zur Sparkasse**. You are sent to the service and to the Sparkasse. Sign in there and confirm the consent, usually in the Sparkasse app. This step belongs to the Sparkasse and is not part of Yuvomi; it can take longer than the rest. Yuvomi keeps the connection process open for 15 minutes.
4. Step 3 of 3: back in Yuvomi you see the accounts you released, each with its name and the last four characters of the IBAN. Select the accounts to take over. For each one choose:
   - the **budget account**: a new account (give it a name) or an existing budget account that is not connected yet;
   - the **visibility**: *shared* (everybody with access to the budget sees the transactions in full) or *private* (others see only date, amount and account). Private needs separate budgets.
5. Choose **Konten übernehmen**. Yuvomi creates the connection and fetches the first transactions at once, as far back as the Sparkasse delivers them. A summary shows the period, the number of new entries, the number matched to existing entries and the number not assigned to a category.

You are the **owner** of the accounts you connect. Only the owner can fetch, renew, change visibility, align the balance and disconnect them.

Tips for an existing budget account: connect it to the existing account instead of creating a new one, and match what you entered by hand (see Matching). If you delete a budget account after disconnecting it and later connect the same IBAN to a new account, transactions come in twice, because the record of what was imported is gone with the account.

### Fetch transactions

Choose **Umsätze abrufen** in the budget to fetch all your connected accounts, or **Abrufen** at one account. The dialog can be closed; the fetch continues.

- Only **booked** transactions are taken. Pending ones come with a later fetch.
- A transaction is **never taken twice**, however often you fetch, also if you have deleted the entry in the meantime.
- The fetch is all-or-nothing per account: if it is interrupted, nothing of that account is half written, and the next fetch gives the result of an uninterrupted one.
- If one account fails, the others carry on, and the result names the account that failed.
- Each entry gets the amount with its sign, the booking date, the merchant as title (otherwise the start of the reference text, otherwise "Bankumsatz"), and a category from your rules, otherwise "Nicht zugeordnet".

If the service or the Sparkasse is not reachable, the budget and everything else in Yuvomi keep working; only the fetch is affected.

### Matching with entries you made yourself

If you entered a payment by hand before the transaction arrived, Yuvomi does not create a second entry. A manual entry on the same account is matched to a bank transaction when the amount is the same to the cent and the dates are at most five days apart. Entries that are still pending and entries of an active subscription count as well. If two entries fit equally well, nothing is matched.

A matched entry keeps its category, title, note, people and receipts; date, merchant and reference text come from the bank. It is marked **Mit Bankumsatz abgeglichen**. If you think the match is wrong, open the entry and choose **Abgleich aufheben**: the entry gets back its earlier state and the transaction becomes an entry of its own. This is no longer possible once the entry or the subscription has been changed since.

### Rules for categories

Rules are personal: each person keeps their own, and they apply to the accounts that person connected.

1. Choose **Regeln** in the budget, or choose **Regel aus dieser Buchung anlegen** at a transaction.
2. Enter a search term (2 to 100 characters, upper and lower case do not matter, for example `REWE`), say whether it is searched in the merchant, the reference text or both, and choose a category and optionally a subcategory.
3. Yuvomi shows how many of your unassigned transactions the rule fits and offers to assign them now.
4. The first rule that fits, in the order shown in the list, decides. Change the order to change which rule wins.

A rule only ever sets the category of **unassigned** transactions. An entry whose category you set yourself is never changed by a rule. Deleting a rule leaves the categories already assigned as they are. A rule whose category was deleted is marked invalid and skipped until you change it.

### See where the money goes

The tab **Statistik** now also shows expenses **by merchant**, next to the view by category. Choose a category or a merchant to see the transactions behind it. You can filter the list of entries by origin (entered by hand or from the bank) and by merchant. The CSV export has two new columns, merchant and reference text.

In a household with separate budgets, the private transactions of other people count in the totals but appear only as a neutral collective item, without merchant and category.

### Limits and notices

- **Household limits** are the category budgets of the monthly plan, as before. A notice appears when a category is over its plan this month. Each person sees the notice for their own view of the plan: with separate budgets, the shared entries of everybody and their own private entries count, but never the private entries of others. A private payment of one person can therefore trigger a notice for that person and not for the other.
- **Personal limits** exist only with separate budgets. Under **Plan → Meine Grenzen** you set a monthly amount per expense category. Only your own expenses of the current month on your own private connected accounts count. Only you see them.
- **Notices** are calculated each time the page is read. You can hide one for the rest of the month with **Ausblenden**. There is no push message and no e-mail.
- A notice also appears from seven days before one of your consents expires.

### Renew a consent

The consent given at the Sparkasse is limited in time (the service grants up to about 180 days; the Sparkasse may give less). Each connected account shows **Freigabe gültig bis …**, and the state *Aktiv*, *Läuft bald ab*, *Abgelaufen* or *Widerrufen*. Before it runs out:

1. Choose **Freigabe erneuern** at the account. You are sent to the Sparkasse like when connecting, and confirm again.
2. Yuvomi shows which of your accounts the Sparkasse released again. Confirm.

The connection, the budget account, the visibility and all booked entries stay, and the next fetch continues where the last one ended. An account that was not released again keeps its history but cannot be fetched (*Nicht freigegeben*); renew again and select it, or disconnect it. If none of the accounts is released again, nothing is changed.

If the consent has expired and you try to fetch, Yuvomi offers the renewal instead.

### Compare the balance

After a fetch Yuvomi knows the booked balance of the Sparkasse. If the balance of the budget account differs, Yuvomi shows the difference and offers **Kontostand angleichen**. That sets the starting balance of the budget account so that both agree; it does not change any entry.

### Change visibility

**Auf privat stellen** and **Auf geteilt stellen** switch an account. All entries that came from this account follow. Entries of other people that were matched to your transactions keep their own visibility and their own data; on *private* they lose merchant and reference text from the bank, which come back on *shared*.

### Disconnect

Choose **Verbindung trennen** at the account and confirm.

- All entries taken so far stay in the budget, and the budget account stays as an ordinary account. No new transactions are fetched.
- Yuvomi deletes the account reference, the IBAN and the stored balance of this account at once.
- If other accounts of the same consent stay connected, the consent stays. The service can only revoke a whole consent, so it is revoked together with the **last** account of that consent.
- Connecting the same account again later does not book the old transactions twice, as long as the budget account that holds them still exists.

A budget account that is connected to a bank cannot be deleted. Disconnect it first.

## Troubleshooting

| What you see | What to do |
|---|---|
| "The data service cannot be reached" | The server cannot open HTTPS to `api.enablebanking.com`, or the service is down. Check the server's internet access and any proxy or firewall; try again later. Nothing else in Yuvomi is affected. |
| "The household's access to the data service is invalid" | An administrator enters the application ID and key again under **Bankverbindung**. |
| Connecting ends at the service with an error about the return address | The registered address does not match `<BASE_URL>/api/v1/budget/bank/callback` exactly. Correct it at the service or in `BASE_URL`. |
| "The data service rejected the request" while connecting | The account was probably not activated for the application (administrator, step 2). |
| "The connection took longer than 15 minutes" | Start connecting again. |
| "The consent has expired or was revoked" | **Freigabe erneuern**. |
| "The data service limits fetches right now" | Wait a few minutes (or until the time shown) and fetch again. |
| A transaction is missing | Only booked transactions are fetched; a pending one arrives later. Compare with the Sparkasse's online banking after the next fetch. |
| Everything must be entered again after a restore | The backup does not contain `BANK_SECRETS_KEY`. See installation.md. |

## What Yuvomi does not do

- It does not take bank logins, PINs or TANs, and it does not start payments.
- It does not fetch by itself on a schedule.
- It does not send bank data to anyone but the service, and it sends no telemetry.
- It takes only euro current accounts with an IBAN. Other banks that the service offers can be added later; see [DECISIONS.md](DECISIONS.md), entry 23.
