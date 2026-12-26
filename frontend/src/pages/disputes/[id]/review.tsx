import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Networks, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { signTransaction } from '@stellar/freighter-api';

import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { ForbiddenState } from '@/components/ui/ForbiddenState';
import { LoadingState } from '@/components/ui/LoadingState';
import { ApiError } from '@/lib/api/client';
import { disputesApi } from '@/lib/api/disputes';
import { getStellarRpcUrl } from '@/lib/api/env';
import type {
  DisputeReview,
  DisputeReviewVideo,
  DisputeRulingOutcome,
  DisputeStatementEntry,
} from '@/lib/api/types';
import { pollTransactionStatus } from '@/lib/stellar/txStatus';

const MAX_NOTES_LENGTH = 2000;
const BPS = 10_000;

const OUTCOMES: { value: DisputeRulingOutcome; label: string; hint: string }[] = [
  { value: 'buyer', label: 'Buyer', hint: 'The seller is fully at fault.' },
  { value: 'seller', label: 'Seller', hint: 'The seller is paid in full.' },
  { value: 'partial', label: 'Partial', hint: 'Both sides carry part of the loss.' },
];

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; review: DisputeReview }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.backendError?.message ?? error.message;
  return error instanceof Error ? error.message : fallback;
}

/** The API stores free text HTML-escaped; React escapes again when rendering. */
function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&');
}

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString() : 'Not recorded';
}

function formatAmount(amount: number): string {
  return `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cNGN`;
}

/** Mirrors `settle_dispute` in the escrow contract, before the platform fee on the seller's part. */
function estimatePayout(trade: DisputeReview['trade'], sellerPercent: number) {
  const total = Number(trade.amountUsdc);
  const lossBps = BPS - sellerPercent * 100;
  const buyerRefund = (total * lossBps * trade.sellerLossBps) / (BPS * BPS);
  return { buyerRefund, sellerReceives: total - buyerRefund };
}

function Statement({ title, entries }: { title: string; entries: DisputeStatementEntry[] }) {
  return (
    <section className="rounded-lg border border-border-default bg-bg-card p-5">
      <h2 className="text-lg font-semibold text-text-primary">{title}</h2>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-text-secondary">No statement submitted.</p>
      ) : (
        <ul className="mt-3 space-y-4">
          {entries.map((entry, index) => (
            <li key={`${entry.createdAt}-${index}`}>
              <p className="whitespace-pre-wrap break-words text-sm text-text-primary">
                {decodeEntities(entry.text)}
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                {entry.source === 'dispute_reason' ? 'Dispute reason' : 'Trade note'},{' '}
                {formatDate(entry.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EvidenceVideos({ videos }: { videos: DisputeReviewVideo[] }) {
  const [selectedId, setSelectedId] = useState(videos[0]?.id);
  const [failedId, setFailedId] = useState<number | null>(null);
  const video = videos.find((item) => item.id === selectedId) ?? videos[0];

  return (
    <section className="rounded-lg border border-border-default bg-bg-card p-5">
      <h2 className="text-lg font-semibold text-text-primary">Proof of delivery</h2>
      {!video ? (
        <p className="mt-3 text-sm text-text-secondary">No delivery video is available for this trade.</p>
      ) : (
        <>
          {failedId === video.id ? (
            <p role="alert" className="mt-3 text-sm text-status-danger">
              This video could not be played. Reload the page to get a new link.
            </p>
          ) : (
            <video
              key={video.id}
              controls
              preload="metadata"
              src={video.url}
              onError={() => setFailedId(video.id)}
              aria-label="Proof of delivery video"
              className="mt-3 aspect-video w-full rounded-md bg-black"
            />
          )}
          <dl className="mt-3 space-y-1 text-sm">
            <div>
              <dt className="inline text-text-secondary">Uploaded: </dt>
              <dd className="inline text-text-primary">{formatDate(video.createdAt)}</dd>
            </div>
            <div>
              <dt className="inline text-text-secondary">Uploaded by: </dt>
              <dd className="inline break-all font-mono text-text-primary">{video.uploadedBy}</dd>
            </div>
            <div>
              <dt className="inline text-text-secondary">GPS location: </dt>
              <dd className="inline text-text-primary">
                {video.lat === null || video.lng === null
                  ? 'Not provided'
                  : `${video.lat.toFixed(6)}, ${video.lng.toFixed(6)}${
                      video.accuracy === null ? '' : ` (within ${Math.round(video.accuracy)} m)`
                    }`}
              </dd>
            </div>
          </dl>
          {videos.length > 1 && (
            <label className="mt-3 block text-sm text-text-secondary">
              Video
              <select
                value={video.id}
                onChange={(event) => setSelectedId(Number(event.target.value))}
                className="mt-1 block w-full rounded-md border border-border-default bg-bg-input px-3 py-2 text-text-primary"
              >
                {videos.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatDate(item.createdAt)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
    </section>
  );
}

function FinancialSummary({ trade }: { trade: DisputeReview['trade'] }) {
  const rows = [
    ['Amount in escrow', formatAmount(Number(trade.amountUsdc))],
    ['Trade status', trade.status],
    ['Buyer share of any loss', `${trade.buyerLossBps / 100}%`],
    ['Seller share of any loss', `${trade.sellerLossBps / 100}%`],
    ['Funded', formatDate(trade.fundedAt)],
    ['Delivered', formatDate(trade.deliveredAt)],
    ['Buyer', trade.buyerAddress],
    ['Seller', trade.sellerAddress],
  ];
  return (
    <section className="rounded-lg border border-border-default bg-bg-card p-5">
      <h2 className="text-lg font-semibold text-text-primary">Financial summary</h2>
      <dl className="mt-3 space-y-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="shrink-0 text-text-secondary">{label}</dt>
            <dd className="break-all text-right text-text-primary">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

async function signAndSubmit(unsignedXdr: string, address: string): Promise<string> {
  const networkPassphrase =
    process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'public' ? Networks.PUBLIC : Networks.TESTNET;

  const signed = await signTransaction(unsignedXdr, { networkPassphrase, address });
  if (signed.error) throw new Error(signed.error.message ?? 'Freighter did not sign the transaction');

  const response = await new rpc.Server(getStellarRpcUrl()).sendTransaction(
    TransactionBuilder.fromXDR(signed.signedTxXdr, networkPassphrase),
  );
  if (response.status !== 'PENDING' && response.status !== 'DUPLICATE') {
    throw new Error('The network did not accept the transaction. Please try again.');
  }
  return response.hash;
}

type SubmitState =
  | { kind: 'idle' }
  | { kind: 'working'; message: string }
  | { kind: 'failed'; message: string }
  | { kind: 'done'; hash: string; confirmed: boolean };

function ResolutionForm({ review }: { review: DisputeReview }) {
  const [outcome, setOutcome] = useState<DisputeRulingOutcome | null>(null);
  const [partialPercent, setPartialPercent] = useState(50);
  const [notes, setNotes] = useState('');
  const [submitState, setSubmitState] = useState<SubmitState>({ kind: 'idle' });

  const working = submitState.kind === 'working';
  const canSubmit = outcome !== null && notes.trim().length > 0 && !working;
  const sellerPercent = outcome === 'buyer' ? 0 : outcome === 'seller' ? 100 : partialPercent;
  const payout = estimatePayout(review.trade, sellerPercent);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!outcome || !canSubmit) return;

    try {
      setSubmitState({ kind: 'working', message: 'Recording your ruling...' });
      const { unsignedXdr } = await disputesApi.submitRuling(review.tradeId, {
        outcome,
        notes: notes.trim(),
        ...(outcome === 'partial' ? { sellerPercent: partialPercent } : {}),
      });

      setSubmitState({ kind: 'working', message: 'Approve the transaction in Freighter...' });
      // Addresses are stored lowercase; Stellar keys are uppercase.
      const hash = await signAndSubmit(unsignedXdr, review.mediatorAddress.toUpperCase());

      setSubmitState({ kind: 'working', message: 'Waiting for the network to confirm...' });
      const result = await pollTransactionStatus(hash).catch(() => null);
      if (result?.status === 'failed') {
        throw new Error('The transaction failed on the network, so no funds moved. Please try again.');
      }
      setSubmitState({ kind: 'done', hash, confirmed: result?.status === 'success' });
    } catch (error) {
      setSubmitState({ kind: 'failed', message: errorMessage(error, 'Could not submit your ruling.') });
    }
  }

  if (submitState.kind === 'done') {
    return (
      <section role="status" className="rounded-lg border border-border-default bg-bg-card p-5">
        <h2 className="text-lg font-semibold text-text-primary">
          {submitState.confirmed ? 'Dispute resolved' : 'Ruling submitted'}
        </h2>
        <p className="mt-2 text-sm text-text-secondary">
          {submitState.confirmed
            ? 'The escrowed funds have been paid out according to your ruling.'
            : 'The network has not confirmed the transaction yet. Check it again in a few minutes.'}
        </p>
        <p className="mt-2 break-all font-mono text-xs text-text-secondary">{submitState.hash}</p>
      </section>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border border-border-default bg-bg-card p-5">
      <h2 className="text-lg font-semibold text-text-primary">Your ruling</h2>

      <fieldset className="mt-4" disabled={working}>
        <legend className="text-sm font-medium text-text-primary">Rule in favour of</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          {OUTCOMES.map(({ value, label, hint }) => (
            <label
              key={value}
              className={`flex cursor-pointer gap-3 rounded-md border p-3 ${
                outcome === value ? 'border-gold bg-gold-muted' : 'border-border-default'
              }`}
            >
              <input
                type="radio"
                name="outcome"
                value={value}
                checked={outcome === value}
                onChange={() => setOutcome(value)}
                required
                className="mt-1 accent-gold"
              />
              <span>
                <span className="block text-sm font-medium text-text-primary">{label}</span>
                <span className="block text-xs text-text-secondary">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {outcome === 'partial' && (
        <div className="mt-4">
          <label htmlFor="seller-percent" className="text-sm font-medium text-text-primary">
            Seller deserves {partialPercent}%, loss is {100 - partialPercent}%
          </label>
          <input
            id="seller-percent"
            type="range"
            min={1}
            max={99}
            value={partialPercent}
            onChange={(event) => setPartialPercent(Number(event.target.value))}
            disabled={working}
            className="mt-2 block w-full accent-gold"
          />
        </div>
      )}

      {outcome && (
        <div className="mt-4 rounded-md bg-bg-elevated p-3 text-sm text-text-primary">
          <p>Buyer is refunded {formatAmount(payout.buyerRefund)}.</p>
          <p>Seller receives {formatAmount(payout.sellerReceives)}, less the platform fee.</p>
          <p className="mt-1 text-xs text-text-secondary">
            The refund covers the seller&apos;s agreed {review.trade.sellerLossBps / 100}% share of the loss.
          </p>
        </div>
      )}

      <div className="mt-4">
        <label htmlFor="ruling-notes" className="text-sm font-medium text-text-primary">
          Ruling notes
        </label>
        <textarea
          id="ruling-notes"
          rows={5}
          required
          maxLength={MAX_NOTES_LENGTH}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          disabled={working}
          aria-describedby="ruling-notes-hint"
          className="mt-1 block w-full rounded-md border border-border-default bg-bg-input px-3 py-2 text-sm text-text-primary"
        />
        <p id="ruling-notes-hint" className="mt-1 text-xs text-text-secondary">
          Explain the evidence behind your decision. {notes.length}/{MAX_NOTES_LENGTH}
        </p>
      </div>

      {submitState.kind === 'failed' && (
        <p role="alert" className="mt-4 text-sm text-status-danger">
          {submitState.message}
        </p>
      )}
      {submitState.kind === 'working' && (
        <p role="status" className="mt-4 text-sm text-text-secondary">
          {submitState.message}
        </p>
      )}

      <Button type="submit" size="lg" className="mt-4" disabled={!canSubmit}>
        Submit ruling
      </Button>
    </form>
  );
}

export default function DisputeReviewPage() {
  const router = useRouter();
  const tradeId = typeof router.query.id === 'string' ? router.query.id : null;
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  const load = useCallback(async (id: string): Promise<LoadState> => {
    try {
      return { kind: 'ready', review: await disputesApi.getReview(id) };
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 401) return { kind: 'signed-out' };
      if (status === 403) return { kind: 'forbidden' };
      if (status === 404) return { kind: 'not-found' };
      return { kind: 'error', message: errorMessage(error, 'Could not load this dispute.') };
    }
  }, []);

  useEffect(() => {
    if (!tradeId) return;
    let cancelled = false;
    void load(tradeId).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [tradeId, load]);

  function retry() {
    if (!tradeId) return;
    setState({ kind: 'loading' });
    void load(tradeId).then(setState);
  }

  return (
    <>
      <Head>
        <title>Dispute review | EziAgric</title>
        <meta name="robots" content="noindex" />
      </Head>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {state.kind === 'loading' && <LoadingState />}

        {state.kind === 'signed-out' && (
          <div role="alert">
            <h1 className="text-2xl font-semibold text-text-primary">Sign in to review this dispute</h1>
            <p className="mt-2 text-sm text-text-secondary">
              Connect the wallet assigned to this dispute, then open this page again.
            </p>
            <Link href="/" className="mt-4 inline-block text-sm font-medium text-gold underline">
              Go to sign in
            </Link>
          </div>
        )}

        {state.kind === 'forbidden' && (
          <ForbiddenState
            title="You are not the mediator for this dispute"
            message="Only the mediator assigned to this dispute can open its review page."
          />
        )}

        {state.kind === 'not-found' && (
          <ErrorState title="Dispute not found" message="There is no dispute for this trade." />
        )}

        {state.kind === 'error' && (
          <ErrorState title="Could not load this dispute" message={state.message} onRetry={retry} />
        )}

        {state.kind === 'ready' && (
          <>
            <h1 className="text-2xl font-semibold text-text-primary">Dispute review</h1>
            <p className="mt-1 break-all text-sm text-text-secondary">
              Trade {state.review.tradeId}, opened {formatDate(state.review.createdAt)}
            </p>

            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <Statement title="Buyer statement" entries={state.review.buyerStatement} />
              <Statement title="Seller statement" entries={state.review.sellerStatement} />
              <EvidenceVideos videos={state.review.videos} />
              <FinancialSummary trade={state.review.trade} />
            </div>

            <div className="mt-6">
              {state.review.canRule ? (
                <ResolutionForm review={state.review} />
              ) : (
                <p role="status" className="text-sm text-text-secondary">
                  This dispute is closed, so it no longer accepts a ruling.
                </p>
              )}
            </div>
          </>
        )}
      </main>
    </>
  );
}
