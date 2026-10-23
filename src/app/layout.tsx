import type { Metadata } from "next";
import { Barlow_Condensed, IBM_Plex_Mono, Rajdhani, Share_Tech_Mono, Sora } from "next/font/google";
import "./globals.css";

const sora = Sora({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sora",
});

const rajdhani = Rajdhani({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-rajdhani",
});

const barlow = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-barlow",
});

const lcd = Share_Tech_Mono({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-lcd",
});

const plex = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex",
});

const synthThemeBoot = `(function(){try{var ids=["wavetable","neon","faceplate","phosphor"];var stored=localStorage.getItem("ml10x-desk.synth-theme");var theme=ids.indexOf(stored)>=0?stored:"wavetable";if(theme==="wavetable"&&stored&&stored!=="wavetable")localStorage.removeItem("ml10x-desk.synth-theme");document.documentElement.dataset.synth=theme;}catch(e){document.documentElement.dataset.synth="wavetable";}})();`;

export const metadata: Metadata = {
  title: "ML10X desk",
  description:
    "Live Web MIDI control for a Morningstar ML10X using the published program-change and control-change map.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-synth="wavetable"
      className={`${sora.variable} ${rajdhani.variable} ${barlow.variable} ${lcd.variable} ${plex.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <script dangerouslySetInnerHTML={{ __html: synthThemeBoot }} />
        {children}
      </body>
    </html>
  );
}
