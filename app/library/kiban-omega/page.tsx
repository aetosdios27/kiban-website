import type { Metadata } from "next";
import { OmegaEssay } from "@/components/omega/essay";

export const metadata: Metadata = {
  title: "Kiban-Ω: storage as algebra",
  description:
    "External synchrony, time-invariant decay, self-locating IDs and GF(2⁸) torn-sector healing: the ideas behind Kiban-Ω, with interactive figures and every measured number.",
  alternates: { canonical: "/library/kiban-omega" },
};

export default function KibanOmegaPage() {
  return <OmegaEssay />;
}
