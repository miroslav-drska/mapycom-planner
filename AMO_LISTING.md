# Firefox Add-ons (AMO) submission

The add-on is plain JavaScript with no bundling or minification. Its XPI contains the readable
extension source; there is no separate build-source archive to provide.

## Listing fields

- **Name:** Mapy.com – Google photos & reviews
- **Summary:** See matching Google Maps photos and reviews alongside places on Mapy.com.
- **Tags:** Mapy.com, Mapy.cz, Google Maps, photos, reviews, maps
- **Description:**

  Adds Google Maps photos, reviews, and a direct Google Maps link to place details on Mapy.com and
  Mapy.cz. When a place detail panel opens, the extension looks up the place with Google Maps so the
  photos and reviews are ready when you need them. You can also search Google Maps for a place name
  from the extension panel.

  Place details, coordinates, and any search text you enter are sent directly from your browser to
  Google Maps. Requests use your existing Google cookies; Google may associate them with your
  account. The extension also requests English place details from Mapy.com. The extension developer
  does not receive this information. See the [privacy policy](https://github.com/miroslav-drska/mapycom-planner/blob/master/PRIVACY.md).

  Google Maps and Mapy.com are third-party services. This extension is not affiliated with or
  endorsed by Google or Seznam.cz.

- **Categories:** Other (desktop Firefox only)
- **Experimental:** No
- **Payment/additional requirements:** No
- **License:** MIT
- **Privacy policy:** `https://github.com/miroslav-drska/mapycom-planner/blob/master/PRIVACY.md`
- **Support website:** `https://github.com/miroslav-drska/mapycom-planner/issues`

## Reviewer notes

1. Install the add-on and accept Firefox's required data collection disclosure. It requests
   `authenticationInfo`, `locationInfo`, `searchTerms`, and `websiteContent` because lookups use the
   browser's Google session and transmit place details, coordinates, and optional search text.
2. Visit `https://mapy.com/`, open a place detail panel, and wait for the Google photos and reviews
   buttons to update. Open either button to inspect the results.
3. Network requests go directly from the browser to Mapy.com and Google Maps. There is no developer
   backend, analytics, or remotely loaded executable code.

## Submission checklist

- Keep the Gecko add-on ID in `extension/manifest.json` unchanged after the first AMO submission.
- Ensure the privacy policy URL above is publicly accessible before submitting.
- Upload `amo-assets/icon-32.png` and `amo-assets/icon-64.png` as the listing icons.
- Run `npm test`, `npm run lint`, and `npm run build`.
- Upload `dist/mapy-google-extras.xpi` from the build. The extension files are unbundled readable
  JavaScript, so no separate source-code package or build instructions are needed.
- Select desktop Firefox; this extension does not declare Android support.
- For future releases, increment the version in both `package.json` and `extension/manifest.json`
  before building and uploading the new XPI on the existing AMO listing.
