import React from 'react';
import { BRAND_FAQS } from '../../data/brandFacts';

/** "About BioCart" on the home page: who runs the shop, where it is and how to reach it. */
export const AboutBrand: React.FC = () => (
  <section className="max-w-7xl mx-auto px-6" id="about-biocart">
    <h2 className="font-serif font-bold text-2xl md:text-3xl text-nature-900 dark:text-nature-400 mb-6">About BioCart</h2>
    <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-6">
      {BRAND_FAQS.map((f) => (
        <div key={f.question}>
          <dt className="font-bold text-sm md:text-base text-nature-800 dark:text-white">{f.question}</dt>
          <dd className="mt-1 text-sm text-charcoal-700 dark:text-slate-300 leading-relaxed [overflow-wrap:anywhere]">{f.answer}</dd>
        </div>
      ))}
    </dl>
  </section>
);
