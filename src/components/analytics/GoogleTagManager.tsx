// Google Tag Manager container for the whole site.
// The container ID lives here only. Set NEXT_PUBLIC_GTM_ID to override it
// (for example a separate staging container).
export const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID || "GTM-NHCWT24D";

// Standard GTM snippet, rendered inside <head>.
export function GoogleTagManagerHead() {
  if (!GTM_ID) return null;
  return (
    <script
      id="gtm-init"
      dangerouslySetInnerHTML={{
        __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','${GTM_ID}');`,
      }}
    />
  );
}

// Fallback for visitors with JavaScript off, rendered right after <body> opens.
export function GoogleTagManagerNoScript() {
  if (!GTM_ID) return null;
  return (
    <noscript>
      <iframe
        src={`https://www.googletagmanager.com/ns.html?id=${GTM_ID}`}
        height="0"
        width="0"
        style={{ display: "none", visibility: "hidden" }}
      />
    </noscript>
  );
}
