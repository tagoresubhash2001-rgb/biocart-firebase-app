import React from 'react';
import { ArrowRight } from 'lucide-react';
import { SecureStorageImage } from '../ui/SecureStorageImage';
import { missingDetails, submissionValues, SUBMISSION_LABEL } from '../../utils/submissionDetails';

const CAN_EDIT = ['DRAFT', 'REVISION_REQUIRED'];

/** Products that are not in the shop yet, with what each one still needs and a button to finish it. */
export const UnfinishedProducts: React.FC<{ submissions: any[]; onComplete: (ids: string[]) => void }> = ({ submissions, onComplete }) => {
  const waiting = submissions.filter((s) => s.status in SUBMISSION_LABEL);
  if (!waiting.length) return null;
  const drafts = waiting.filter((s) => s.status === 'DRAFT');
  const oneBatch = drafts.length > 1 && drafts.every((d) => d.batchId === drafts[0].batchId);
  return (
    <section className="bg-white border border-amber-300 rounded-2xl overflow-hidden" data-testid="unfinished-products">
      <div className="p-4 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">{waiting.length} product{waiting.length === 1 ? '' : 's'} not in the shop yet</h2>
          <p className="text-sm">
            {drafts.length
              ? `${drafts.length} draft${drafts.length === 1 ? '' : 's'}: fill in the missing details, then send ${drafts.length === 1 ? 'it' : 'them'} to BioCart for approval.`
              : 'BioCart is working on these. You will get a notification.'}
          </p>
        </div>
        {oneBatch && (
          <button type="button" onClick={() => onComplete(drafts.map((d) => d.id))} className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer">
            Complete all {drafts.length} <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>
      <ul className="divide-y divide-slate-200">
        {waiting.map((s) => {
          const v = submissionValues(s);
          const missing = s.status === 'DRAFT' ? missingDetails(v) : [];
          return (
            <li key={s.id} className="p-4 flex flex-wrap items-center gap-3">
              <SecureStorageImage storagePath={v.image} alt="" className="w-16 h-16 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0" />
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm font-bold">{v.name || 'No name yet'}</p>
                <p className="text-sm">{Number(v.price) > 0 ? `₹${v.price} · ` : ''}{SUBMISSION_LABEL[s.status]}</p>
                {missing.length > 0 && <p className="text-sm font-semibold text-amber-900">Still needed: {missing.join(', ')}</p>}
                {['REVISION_REQUIRED', 'REJECTED'].includes(s.status) && s.adminFeedback && <p className="text-sm font-semibold text-amber-900">BioCart says: {s.adminFeedback}</p>}
              </div>
              {CAN_EDIT.includes(s.status) && (
                <button type="button" onClick={() => onComplete([s.id])} className="px-4 py-2 rounded-xl border border-emerald-700 text-emerald-800 hover:bg-emerald-50 text-sm font-bold cursor-pointer">
                  {s.status === 'DRAFT' ? (missing.length ? 'Complete' : 'Review and send') : 'Edit and send again'}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
