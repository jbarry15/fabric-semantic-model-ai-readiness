#!/usr/bin/env node
import { parseArgs } from 'node:util';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseJson, readText } from './lib/model.mjs';
import { attachReview, verifyAttachedReview } from './lib/review.mjs';
import { render, writeOutputs } from './lib/report.mjs';

// Local report enrichment only: no API client, model writer or query executor.
export async function main(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: {
    assessment: { type: 'string' }, recommendations: { type: 'string' },
    out: { type: 'string' }, help: { type: 'boolean' }, verify: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node review.mjs --assessment <assessment.json> --recommendations <review.json> --out <new-folder>\nnode review.mjs --verify --assessment <reviewed-assessment.json>\nAttach evidence-referenced recommendations or verify attached review records. No model collection or changes.');
    return 0;
  }
  if (values.verify) {
    if (!values.assessment || values.recommendations || values.out) throw new Error('--verify requires --assessment and cannot be combined with --recommendations or --out.');
    const report = parseJson(await readText(values.assessment), 'assessment.json');
    const result = verifyAttachedReview(report);
    if (!result.complete) {
      console.error(`Assistant review incomplete: ${result.reason} Failed captures: ${result.failed}.`);
      return 2;
    }
    console.log(`Assistant review records verified for ${result.captured} captured models; ${result.failed} failed captures remain unreviewed. Unavailable evidence and owner validation remain limitations; this is not a certification.`);
    return 0;
  }
  if (!values.assessment || !values.recommendations || !values.out) throw new Error('Require --assessment, --recommendations and --out; see --help.');
  const report = parseJson(await readText(values.assessment), 'assessment.json');
  const draft = parseJson(await readText(values.recommendations), 'review.json');
  const reviewed = attachReview(report, draft);
  const output = await writeOutputs(values.out, {
    'index.html': render(reviewed), 'assessment.json': JSON.stringify(reviewed, null, 2),
  });
  console.log(`Reviewed report: ${path.join(output, 'index.html')}\nRecommendations only; no model changes. Capture evidence and untested boundaries are unchanged.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; }).catch(error => {
    console.error(`Review stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
