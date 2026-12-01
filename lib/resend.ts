import { Resend } from "resend";
import { isPreviewDeployment, createPreviewResendStub } from "@/lib/preview-isolation";

// Lazy factory — ne példányosodjon build-időben, csak futásidőben
export function getResend() {
  // Preview: fail-closed – e-mail soha nem megy ki (és hiányzó RESEND_API_KEY sem dob).
  if (isPreviewDeployment()) return createPreviewResendStub() as unknown as Resend;
  return new Resend(process.env.RESEND_API_KEY);
}
