/** Pages a visitor enters from outside the app: arriving from them still shows the splash. */
export const SPLASH_ENTRY_PATHS = ["/", "/login", "/setup"];

// Runs while the server HTML is parsed, before first paint and before hydration, so an in-app full page load never
// flashes the splash. It lives in the root layout's <head>: rendered from a client component, React 19 warns
// "Encountered a script tag while rendering React component" on client renders and never runs it (B-11).
export const splashGuardScript = `try{var r=document.referrer;if(r){var u=new URL(r);if(u.origin===location.origin&&${JSON.stringify(SPLASH_ENTRY_PATHS)}.indexOf(u.pathname)<0)document.documentElement.setAttribute("data-splash-seen","")}}catch(e){}`;
export const splashGuardStyle = "html[data-splash-seen] .splash-overlay{display:none!important}";
