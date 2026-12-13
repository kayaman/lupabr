import logoMarkUrl from '@design-system/assets/logo-mark.svg';
import { forwardRef } from 'react';

/**
 * NF-F-1: 1080×1080 brand-spec card rendered offscreen, captured by
 * html2canvas-pro into a PNG for one-tap social sharing.
 *
 * Render this hidden (left: -10000px, fixed) so live layout isn't disturbed,
 * but keep it in the document so the captured image has correct font metrics.
 */

export type AnswerCardData = {
  eyebrow: string;
  number: string;
  label: string;
  lead?: string;
  topSource?: string;
};

export const AnswerCardTemplate = forwardRef<HTMLDivElement, { data: AnswerCardData }>(
  function AnswerCardTemplate({ data }, ref) {
    return (
      <div
        ref={ref}
        className="answer-card"
        aria-hidden="true"
        // Off-screen so html2canvas can capture without affecting layout.
        style={{ position: 'fixed', left: -10000, top: 0 }}
      >
        <header className="answer-card-header">
          <img className="answer-card-mark" src={logoMarkUrl} alt="" width={48} height={48} />
          <span className="answer-card-wordmark">
            Lupa<span className="answer-card-dot">.</span>
          </span>
          <span className="answer-card-tag">BRASIL</span>
        </header>

        <div className="answer-card-eyebrow">{data.eyebrow}</div>

        <div className="answer-card-callout">
          <div className="answer-card-number">{data.number}</div>
          <div className="answer-card-label">{data.label}</div>
        </div>

        {data.lead && <p className="answer-card-lead">{data.lead}</p>}

        <footer className="answer-card-footer">
          {data.topSource && <div className="answer-card-source">Fonte: {data.topSource}</div>}
          <div className="answer-card-url">lupabr.magj.dev</div>
        </footer>
      </div>
    );
  },
);
