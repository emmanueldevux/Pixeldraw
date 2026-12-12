// Google tag for the whole site, exactly as Google Analytics gives it under
// Admin > Data streams > Set up a Google tag > Install manually.
// The tag ID lives here only. Set NEXT_PUBLIC_GTM_ID to override it.
export const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID || "GTM-NHCWT24D";

// Rendered inside <head> on every page.
export function GoogleTagManagerHead() {
  if (!GTM_ID) return null;
  return (
    <>
      <script async src={`https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`} />
      <script
        id="google-tag-init"
        dangerouslySetInnerHTML={{
          __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());`,
        }}
      />
    </>
  );
}
