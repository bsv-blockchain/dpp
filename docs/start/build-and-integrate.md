# Customise your app

In [your starter project](../README.md), open `apps/web/src/lib/site.ts`. Change `SITE_NAME` and save the file.

```ts
export const SITE_NAME = 'Fitzroy Leather Workshop'
```

The new name appears beside the logo. Set your colours in `apps/web/src/brand.css`.

## Change the example product

In `apps/web/src/lib/examples.ts`, find `INVENTED` and change these values. Leave the other fields in place.

| Field | New value |
|---|---|
| `name` | `'Harbour travel satchel'` |
| `careNote` | `'Wipe with a damp cloth.'` |

Save the file. Choose **Issue a passport** → **General** → **Load example**. The form should now say **Harbour travel satchel**. This changes the next example you load. To correct a passport you already issued, [update that passport](app-quick-start.md#update-the-same-passport).

## Choose the fields for your product

The **General** form uses a set of field rules called a [profile](../profiles/README.md). For a bag, customers might need to see the materials and care instructions. A workshop might also need private service notes.

| What you want to change | Where to edit it in `my-dpp` |
|---|---|
| Which product types staff can choose | `apps/web/src/pages/new-passport.tsx` |
| How the general form displays and collects fields | `apps/web/src/components/passport-form.tsx` |
| What customers see when they scan a label | `apps/web/src/pages/public-passport.tsx` |
| How the API handles products and passports | `apps/api/src/server.ts` |

Changing a form label does not change the field that other apps read. Keep sending `careNote` for care instructions. [Check the general fields](../profiles/general.md#inspect-the-fields) before adding a new one.

## Connect your catalogue

[Create two passports from one catalogue product](connect-your-catalogue.md). The bags share a product number but have different serial numbers. Correcting the first bag's passport leaves the second one alone.

## Add passports to an existing app

If your app already has a product form, [send its data to the starter API](connect-your-catalogue.md). If you want to handle signing in your own Node.js app, [build a signed record with the npm packages](../packages/build-an-application.md). For another language, [use the specification and test cases](../implement/README.md).

When you're ready to keep drafts between restarts or try publishing, [configure the starter](../packages/create-dpp-app.md).
