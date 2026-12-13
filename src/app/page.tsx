import type { Metadata } from "next";
import { SiteNav } from "@/components/landing/nav";
import { Hero } from "@/components/landing/hero";
import { Eyebrow, Lede, Points, SectionTitle, WRAP } from "@/components/landing/section";
import { Squiggle } from "@/components/fun/stickers";
import { ClockDemo } from "@/components/landing/clock-demo";
import { ReceiptDemo } from "@/components/landing/receipt-demo";
import { Incidents } from "@/components/landing/incidents";
import { Roles } from "@/components/landing/roles";
import { Features } from "@/components/landing/features";
import { VerifySlip } from "@/components/landing/verify-slip";
import { Close } from "@/components/landing/close";
import { Flow } from "@/components/landing/flow";
import { Reveal } from "@/components/landing/reveal";
import { ClockLock, DeviceClock, DeviceSave, EyeObserve, Gavel, IncidentNote, PenWrite, PersonDecide, ServerClock, ServerTick } from "@/components/landing/pictograms";

export const metadata: Metadata = {
  title: { absolute: "Fairmark · Exams you can trust, even when the Wi-Fi can't" },
  description:
    "Secure online exams where the server keeps the clock, every answer gets a receipt, and integrity observations are explained to a person instead of judged by a machine.",
};

export default function Home() {
  return (
    <div className="overflow-x-clip bg-background text-foreground">
      <SiteNav />
      <main id="main">
        <Hero />

        <section id="how" aria-labelledby="how-title" className="mt-20 scroll-mt-16 border-t border-border py-24 md:mt-24 md:py-32">
          <div className={WRAP}>
            <Reveal className="text-center">
              <Eyebrow className="mb-5">Time and saving</Eyebrow>
              <SectionTitle id="how-title" className="mx-auto">Two questions a candidate never has to ask.</SectionTitle>
              <Lede className="mx-auto">
                &ldquo;How long do I have?&rdquo; and &ldquo;Is my latest answer saved?&rdquo; are answered on screen at all
                times, by the server, even when the connection drops.
              </Lede>
            </Reveal>

            <div className="mt-20">
              <div className="text-center">
                <p className="font-mono text-[12px] text-muted-foreground">01</p>
                <h3 className="mt-1 text-[clamp(1.5rem,2.4vw,2rem)] font-semibold tracking-[-0.025em]">How long do I have?</h3>
                <p className="mt-1 text-[16px] text-muted-foreground">The server keeps the clock, not the device.</p>
              </div>
              <Flow
                className="mx-auto mt-10 max-w-4xl"
                label="Time: the server sets the deadline once; the device clock cannot change it."
                nodes={[
                  { icon: <ServerClock />, label: "Server clock" },
                  { icon: <ClockLock />, label: "Deadline locked", tone: "brand" },
                  { icon: <DeviceClock />, label: "Device clock", tone: "no" },
                ]}
              />
              <div className="mt-14 grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-20">
                <Points items={["Set once, when the attempt starts", "Nothing on the device can move it", "No accidental extra time"]} />
                <Reveal delay={0.1}><ClockDemo /></Reveal>
              </div>
            </div>

            <div className="mt-28">
              <div className="text-center">
                <p className="font-mono text-[12px] text-muted-foreground">02</p>
                <h3 className="mt-1 text-[clamp(1.5rem,2.4vw,2rem)] font-semibold tracking-[-0.025em]">Is my answer saved?</h3>
                <p className="mt-1 text-[16px] text-muted-foreground">Every answer gets a receipt, even offline.</p>
              </div>
              <Flow
                className="mx-auto mt-10 max-w-4xl"
                label="Saving: an answer is saved with a receipt; offline it is kept on the device and sent later."
                nodes={[
                  { icon: <PenWrite />, label: "You answer" },
                  { icon: <DeviceSave />, label: "Kept on device" },
                  { icon: <ServerTick />, label: "Server receipt", tone: "brand" },
                ]}
              />
              <div className="mt-14 grid items-center gap-12 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] lg:gap-20">
                <Points className="lg:order-2" items={["Numbered revisions", "Kept on the device when offline", "Honest about the limits"]} />
                <Reveal className="lg:order-1" delay={0.1}><ReceiptDemo /></Reveal>
              </div>
            </div>
          </div>
        </section>

        <section id="integrity" aria-labelledby="integrity-title" className="scroll-mt-16 border-y border-border bg-band py-24 md:py-32">
          <div className={WRAP}>
            <Reveal className="text-center">
              <Eyebrow className="mb-5">Integrity</Eyebrow>
              <SectionTitle id="integrity-title" className="mx-auto">Who decides what an observation means? <span className="relative whitespace-nowrap text-primary">A person.<Squiggle className="absolute -bottom-3 left-0 h-4 w-full" color="var(--sun)" /></span></SectionTitle>
              <Lede className="mx-auto">
                Fairmark notes only what the candidate was told about at the start: leaving the page, exiting full screen,
                blocked pastes, dropped connections. It groups them into incidents with a plain explanation, and a person
                decides what, if anything, happens next.
              </Lede>
            </Reveal>
            <Flow
              className="mx-auto mt-12 max-w-5xl"
              label="Integrity: observations are grouped into one explained incident, a person decides, nothing is automatic."
              nodes={[
                { icon: <EyeObserve />, label: "3 observations" },
                { icon: <IncidentNote />, label: "1 incident" },
                { icon: <PersonDecide />, label: "A person decides", tone: "brand" },
                { icon: <Gavel />, label: "Auto penalty", tone: "no" },
              ]}
            />
            <Reveal><Incidents /></Reveal>
          </div>
        </section>

        <section id="roles" aria-labelledby="roles-title" className="scroll-mt-16 border-t border-border py-24 md:py-32">
          <div className={WRAP}>
            <Reveal className="text-center">
              <Eyebrow className="mb-5">Roles</Eyebrow>
              <SectionTitle id="roles-title" className="mx-auto">One platform, three roles.</SectionTitle>
              <Lede className="mx-auto">Each role sees only what it needs. Every permission is checked on the server, not just hidden in the interface.</Lede>
            </Reveal>
            <Reveal delay={0.1}><Roles /></Reveal>
          </div>
        </section>

        <section id="features" aria-labelledby="features-title" className="scroll-mt-16 border-y border-border bg-band py-24 md:py-32">
          <div className={WRAP}>
            <div className="grid items-end gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
              <div>
                <Eyebrow className="mb-5">Features</Eyebrow>
                <SectionTitle id="features-title">And the details that make it work.</SectionTitle>
                <Lede>
                  Every published result carries a random verification code and a QR code. Anyone holding the PDF can check
                  it on the public verify page, which shows masked details only.
                </Lede>
              </div>
              <VerifySlip />
            </div>
            <Reveal><Features /></Reveal>
          </div>
        </section>

        <Close />
      </main>
    </div>
  );
}
