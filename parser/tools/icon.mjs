import sharp from 'sharp';
// Icon: ein Plan-Blatt mit durchgestrichenem Wert und Pfeil – das Motiv der App.
const svg = (dark) => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="${dark ? '#1a1f3d' : '#4f6bff'}"/><stop offset="1" stop-color="${dark ? '#0b0d1a' : '#2a36c9'}"/>
 </linearGradient>
 <linearGradient id="card" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="${dark ? '#2b3266' : '#ffffff'}"/><stop offset="1" stop-color="${dark ? '#222852' : '#eef1ff'}"/>
 </linearGradient>
</defs>
<rect width="1024" height="1024" fill="url(#bg)"/>
<rect x="212" y="196" width="600" height="640" rx="84" fill="url(#card)"/>
<rect x="212" y="196" width="600" height="132" rx="84" fill="${dark ? '#7a90ff' : '#3851e6'}"/>
<rect x="212" y="262" width="600" height="66" fill="${dark ? '#7a90ff' : '#3851e6'}"/>
<g font-family="Arial, Helvetica, sans-serif" font-weight="700">
 <text x="300" y="530" font-size="150" fill="${dark ? '#8d94c0' : '#9aa3c9'}">De</text>
 <rect x="286" y="472" width="210" height="22" rx="11" fill="#ff4d4f"/>
 <path d="M522 482 h88 m-34 -38 l40 38 l-40 38" stroke="${dark ? '#c9d0ff' : '#3851e6'}" stroke-width="26" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
 <text x="648" y="530" font-size="150" fill="${dark ? '#ffffff' : '#141a3d'}">E</text>
</g>
<rect x="300" y="620" width="424" height="34" rx="17" fill="${dark ? '#3b4380' : '#d9defa'}"/>
<rect x="300" y="696" width="300" height="34" rx="17" fill="${dark ? '#3b4380' : '#d9defa'}"/>
</svg>`;
await sharp(Buffer.from(svg(false))).flatten({ background: '#2a36c9' }).png().toFile('../App/Assets.xcassets/AppIcon.appiconset/icon-1024.png');
await sharp(Buffer.from(svg(true))).flatten({ background: '#0b0d1a' }).png().toFile('../App/Assets.xcassets/AppIcon.appiconset/icon-1024-dark.png');
