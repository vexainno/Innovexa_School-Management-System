// Provider interfaces for external services. No provider is hardcoded:
// each deployment selects one with environment secrets once the school's
// providers are confirmed. Until then the functions report "not configured".

export interface PaymentRequest {
  invoiceId: string;
  studentId: string;
  amountMinor: number; // integer amount in the currency's minor unit
  currency: string; // ISO 4217, from school_profile.currency_code
  payer: { name: string; phone?: string; email?: string };
  returnUrl?: string;
}

export interface PaymentInitiation {
  providerReference: string;
  status: 'pending' | 'requires_action';
  redirectUrl?: string;
  instructions?: string;
}

export interface VerifiedPaymentEvent {
  providerReference: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  amountMinor: number;
  currency: string;
  occurredAt: string;
  raw: unknown;
}

export interface PaymentProvider {
  readonly name: string;
  initiate(request: PaymentRequest): Promise<PaymentInitiation>;
  /** Must verify the provider's signature; return null for an invalid or untrusted event. */
  verifyWebhook(req: Request, rawBody: string): Promise<VerifiedPaymentEvent | null>;
}

export interface OutboundMessage {
  channel: 'email' | 'sms';
  to: string;
  subject?: string;
  body: string;
}

export interface MessageProvider {
  readonly name: string;
  readonly channel: 'email' | 'sms';
  send(message: OutboundMessage): Promise<{ providerMessageId: string }>;
}

/** Returns the configured payment provider, or null when none is configured. */
export function paymentProvider(): PaymentProvider | null {
  const name = Deno.env.get('PAYMENT_PROVIDER');
  if (!name) return null;
  // Register concrete adapters here once a provider is chosen, e.g.
  //   case 'example': return new ExamplePaymentProvider(Deno.env.get('EXAMPLE_SECRET')!);
  throw new Error(`Payment provider "${name}" is not implemented`);
}

/** Returns the configured provider for a channel, or null when none is configured. */
export function messageProvider(channel: 'email' | 'sms'): MessageProvider | null {
  const name = Deno.env.get(channel === 'email' ? 'EMAIL_PROVIDER' : 'SMS_PROVIDER');
  if (!name) return null;
  throw new Error(`${channel} provider "${name}" is not implemented`);
}
