// Pre-paint head script for the Christmas theme — NO imports on purpose: the root layout
// (a server component) imports this, and lib/season.ts pulls in axios. See lib/season.ts.

export const SEASON_STORAGE_KEY = "lolo-season-mode";
/** sessionStorage: the home intro (components/season/NewYearIntro.tsx) already played this session. */
export const INTRO_SEEN_KEY = "lolo-ny-intro";
/** components/SplashIntro.tsx's own key + its on-screen time (DISPLAY_MS + FADE_MS). */
export const SPLASH_SEEN_KEY = "loloshop_splash_seen";
export const SPLASH_MS = 2700;
const BAGHDAD_OFFSET_MS = 3 * 3_600_000;

/** Inline <head> script. Plain ES5, no imports — it runs before React. */
export function seasonBootScript(): string {
  return `try{var d=document.documentElement,m=null;try{m=localStorage.getItem('${SEASON_STORAGE_KEY}')}catch(e){}var on;if(m==='on')on=true;else if(m==='off')on=false;else{var b=new Date(Date.now()+${BAGHDAD_OFFSET_MS}),md=(b.getUTCMonth()+1)*100+b.getUTCDate();on=md>=1215||md<=107}if(on)d.dataset.loloSeason='newyear';try{if(sessionStorage.getItem('${INTRO_SEEN_KEY}'))d.dataset.loloIntroSeen='';if(!sessionStorage.getItem('${SPLASH_SEEN_KEY}'))d.dataset.loloSplash=''}catch(e){}}catch(e){}`;
}

