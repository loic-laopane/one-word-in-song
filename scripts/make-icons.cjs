// Génère les sources d'icône et d'écran de démarrage à partir du logo du verso des cartes.
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');
// Usage : node scripts/make-icons.cjs  (nécessite Playwright), puis npx @capacitor/assets generate --android
// L’écran de démarrage natif vient ensuite du visuel : python3 scripts/make-splash.py (remplace les splash.png générés).
const OUT=path.join(__dirname,'..','assets');
const FONT=path.join(__dirname,'..','node_modules/@fontsource/rubik/files/rubik-latin-800-normal.woff2');
const K='#2f6fe0', KD='#0d1638', CREAM='#f4ead5', PINK='#ff2e88';
// Logo de l'app (icône et écran de démarrage) : un vinyle traversé du titre. Les versos des cartes ont leur propre dessin (src/ui/card.ts).
const logo=`
  <circle cx="100" cy="150" r="60" fill="#0b0c16" stroke="${K}" stroke-width="6"/>
  <g fill="none" stroke="${CREAM}" stroke-width="1.1" opacity=".22"><circle cx="100" cy="150" r="52"/><circle cx="100" cy="150" r="45"/><circle cx="100" cy="150" r="38"/><circle cx="100" cy="150" r="31"/></g>
  <path d="M62 120a48 48 0 0 1 30-17" fill="none" stroke="${CREAM}" stroke-width="3" stroke-linecap="round" opacity=".35"/>
  <circle cx="100" cy="150" r="17" fill="${K}"/><circle cx="100" cy="150" r="3.2" fill="${CREAM}"/>
  <g transform="rotate(-9 100 150)" text-anchor="middle" font-family="R" font-weight="800" paint-order="stroke">
    <text x="100" y="112" font-size="27" textLength="150" lengthAdjust="spacingAndGlyphs" fill="${CREAM}" stroke="#0009" stroke-width="2">ONE WORD</text>
    <rect x="52" y="186" width="96" height="24" rx="12" fill="${K}"/>
    <text x="100" y="204" font-size="15" letter-spacing="2.5" fill="#fff">IN SONG</text>
  </g>`;
const logoIcon=logo;
// Pavés « brouillés » du fond, comme sur le verso, autour du logo.
const bars=(op)=>`<g fill="${K}" opacity="${op}">${[[38,30,58,7],[26,52,62,7],[150,30,16,6],[110,52,50,5],[48,70,40,7],[156,72,10,8],[24,226,40,7],[34,244,46,6],[130,234,36,6],[158,226,10,8],[132,256,50,6],[116,272,56,6]].map(([x,y,w,h])=>`<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`).join('')}</g>`;
// size : côté de la vue centrée sur le logo (plus grand = logo plus petit).
const svg=({size,bg=true,barsOp=0,withLogo=true,mark=logo})=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${100-size/2} ${150-size/2} ${size} ${size}" width="100%" height="100%">
  ${bg?`<rect x="-2000" y="-2000" width="4000" height="4000" fill="${KD}"/><radialGradient id="v" cx=".5" cy=".5" r=".7"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient><rect x="${100-size/2}" y="${150-size/2}" width="${size}" height="${size}" fill="url(#v)"/>`:''}
  ${barsOp?bars(barsOp):''}${withLogo?mark:''}</svg>`;
const jobs=[
  ['icon-only.png',1024,svg({size:230,barsOp:.45,mark:logoIcon})],
  // L'icône adaptative est rognée en cercle (ou en carré arrondi) : le logo doit tenir dans le cercle.
  ['icon-foreground.png',1024,svg({size:300,bg:false,mark:logoIcon})],
  ['icon-background.png',1024,svg({size:300,barsOp:.4,withLogo:false})],
  ['splash.png',2732,svg({size:700,mark:logoIcon})],
  ['splash-dark.png',2732,svg({size:700,mark:logoIcon})],
];
// Visuel de l'écran de démarrage (src/assets/splash.jpg), en portrait.
const splashJpg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="100%" height="100%">
  <radialGradient id="g" cx=".5" cy=".42" r=".75"><stop offset="0" stop-color="#3a1170"/><stop offset="1" stop-color="#0e0522"/></radialGradient>
  <rect width="1080" height="1920" fill="url(#g)"/>
  <g transform="translate(540 820) scale(4.4) translate(-100 -150)">${logo.replaceAll(K,PINK)}</g>
  <text x="540" y="1250" text-anchor="middle" font-family="R" font-weight="800" font-size="46" fill="${CREAM}" opacity=".8">Un mot, des chansons</text>
</svg>`;
(async()=>{const b=await chromium.launch();
// --splash : seulement le visuel de l'écran de démarrage, sans régénérer les icônes.
for(const [name,px,s] of process.argv.includes('--splash')?[]:jobs){const p=await b.newPage({viewport:{width:px,height:px}});
  await p.setContent(`<style>@font-face{font-family:R;font-weight:800;src:url(data:font/woff2;base64,${fs.readFileSync(FONT).toString('base64')})}html,body{margin:0;background:transparent}</style>${s}`);
  await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100);
  await p.screenshot({path:path.join(OUT,name),omitBackground:name==='icon-foreground.png'});await p.close();}
{const p=await b.newPage({viewport:{width:1080,height:1920}});
  await p.setContent(`<style>@font-face{font-family:R;font-weight:800;src:url(data:font/woff2;base64,${fs.readFileSync(FONT).toString('base64')})}html,body{margin:0}</style>${splashJpg}`);
  await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100);
  await p.screenshot({path:path.join(__dirname,'..','src/assets/splash.jpg'),type:'jpeg',quality:86});await p.close();}
await b.close();})();
