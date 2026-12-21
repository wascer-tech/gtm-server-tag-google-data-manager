# Google Conversion Events Wascer

A Google Tag Manager **server** tag that sends conversions to Google Ads, Google
Analytics and Floodlight through the Google Data Manager API. It covers the sale
that happens on the site, the one confirmed later, such as a payment approved
hours after the visit, the store sale and the phone call.

Built by [Wascer](https://wascer.com) for the server containers we host, and free
for anyone to use.

## What the template does

1. Sends the conversion with order ID, value, currency, date and cart.
2. Finds `gclid`, `gbraid`, `wbraid` and `dclid` in the event data, in the page
   address and in the Google cookies.
3. Hashes email, phone and name with SHA-256. Values that arrive hashed pass
   through unchanged.
4. Sends the same conversion to up to 10 destinations, in one or more accounts.
5. Saves the ad parameters of the landing page in a cookie, so a conversion sent
   later can carry them.
6. Checks the event before sending. When something is missing, no request is
   spent and the reason goes to the log.

## Installation

1. In your **server** container, open **Templates**, then **Tag Templates**,
   then **New**.
2. Open the three dot menu and choose **Import**.
3. Pick `template.tpl` from this repository and save.
4. In the Wascer dashboard, connect the Google account that has access to the
   Google Ads account. Skip this step if you use your own service account.
5. Create a tag from the template, add the conversion and attach the trigger of
   your purchase event.
6. Turn on **Test without recording the conversion**, open the preview and check
   the answer. Turn it off before you publish, otherwise Google records nothing.

## Updating from Google Data Manager

This version replaces the previous template of this repository, and the fields
changed. Import it as a new template, create the tag again and pause the old one.
Do not leave both running.

- The account and the conversion action now live in a table, one per row.
- `ad_user_data` and `ad_personalization` go out in the format Google accepts.
- Phones need the country code. If yours arrive like `11 99999-9999`, turn on
  **Add 55 to phones that come without the country code**.
- Currency has no default value anymore. Send it in the event or fill the field.

## Fields

| Group | What it decides |
|---|---|
| What this tag does | Send a conversion, or remember the ad click on page view. |
| Connection | The Google account connected to Wascer or your own service account, and where to send. |
| Conversion | Order ID, value, currency, date and start of the phone call. Also accepts a list of events. |
| Customer | Email, phone, address, and whether the customer is new or returning. |
| Ad click | Click IDs, session attributes, lead ID, match ID and data of the landing page. |
| Cart | Items, Merchant Center account, feed, discount and coupons. |
| Device | User agent, IP, screen, brand, model, system and browser. |
| Store and location | Store code, city, state and country. |
| Custom variables and experimental fields | Variables created in Google Ads or Floodlight, and fields Google asked you to test. |
| Google Analytics | Event name, client ID, user ID, event parameters and user properties. |
| Floodlight | Quantity, `dclid`, impression ID and encrypted user IDs. |
| Consent | Whether the tag waits for `ad_storage`, and the consent sent to Google. |
| Delivery and logs | Encrypted data, test mode, waiting for the answer, console and BigQuery. |

A field you fill always wins over the value found in the event data.

## Where to send

| Product | Account ID | Conversion ID |
|---|---|---|
| Google Ads | The account that owns the conversion action. | The `ctId` number in the address of the conversion action, under **Goals**. |
| Google Analytics | The property ID. | The measurement ID, for example `G-ABC123`. |
| Floodlight | The Floodlight configuration ID. | The activity ID. |

Google Analytics and Floodlight only work with your own service account.

**Manager account ID**: only for Google Ads, when the connected user reaches the
account through a manager account (MCC).

## What Google needs

The tag checks these rules before sending.

| Conversion | Needs |
|---|---|
| Google Ads | One of these: click ID, session attributes, email, phone, IP, or the full address with first name, last name, country and postal code. |
| Google Ads, store sale | Store code, order ID, value, currency, and email, phone or full address. |
| Google Ads, phone call | Start of the call and the phone of the caller. |
| Google Analytics | Event name, and the client ID on the website or the app instance ID in the app. |
| Floodlight | A click ID, match ID, impression ID, mobile device ID or encrypted user ID. |

Every item of the cart needs an ID. An item without it is left out, and the cart
only goes when there is at least one item. Dates accept a Unix timestamp or the
format `2026-01-31T10:00:00-03:00`.

## Tests

```
node test/run.js
```

## Requirements

A Google Tag Manager **server** container.
Templates published by Wascer are tested against the container images we host.

## Support

Open an issue in this repository, or reach the team at
[wascer.com](https://wascer.com). If you host your server container with Wascer,
support is included in your plan.

## License

Apache License 2.0. See [LICENSE](LICENSE).
