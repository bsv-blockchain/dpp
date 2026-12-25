# Create and update your first passport

With Node.js 22 or later and npm, run this once in a terminal.

```sh
npm create @bsv/dpp-app@latest && cd my-dpp && npm run dev
```

Open the **Local** link and wait for **Draft mode**. With **Sample brand** you can try this without an account or payment. If you see **Sign in**, [create a brand first](../packages/create-dpp-app.md#keep-drafts-between-restarts).

## Add a product

1. Choose **Issue a passport** → **General** → **Load example**.
2. Under **Identification**, change **Product name** from **Harbour weekend satchel** to **Harbour travel satchel**.
3. Under **Durability**, set **How to look after it** to **Wipe with a damp cloth.**
4. Choose **Review**, check the public details, tick the confirmation box and choose **Issue draft passport**.

Choose **View public passport**. This is what a customer would see. Look for the name and care instructions you entered.

## Update the same passport

Go back to the passport in your workspace. Suppose the maker wants to add advice about caring for the leather.

1. Choose **Update**. Change **How to look after it** to **Wipe with a damp cloth. Condition the leather twice a year.**
2. Re-enter any private details you want to keep. The form leaves those fields blank.
3. Choose **Review**, check the public details, tick the box and choose **Save update**.

Open **History**. You should see [two entries for the same item](follow-a-product.md#the-maker-corrects-the-care-instructions). The first created the passport (`ISSUE`). The second changed the care instructions (`UPDATE`). Choose **View public passport** again to see the new advice.

Without a database, stopping the app clears your drafts. To restart, run `npm run dev` inside `my-dpp`.

**[Customise the app for your products](build-and-integrate.md)**
