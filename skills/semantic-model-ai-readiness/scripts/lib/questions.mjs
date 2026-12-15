import { parseJson, screenCredentials } from './model.mjs';

// Owner-supplied requirements, not model input or executable queries.
export function readQuestions(text) {
  screenCredentials(text, 'Business question context');
  const questions = parseJson(text, 'Business question context');
  if (!Array.isArray(questions) || !questions.length || questions.length > 100) {
    throw new Error('Business questions must be an array of 1-100 question objects.');
  }
  const ids = new Set();
  return questions.map(q => {
    if (!q || typeof q.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(q.id) || ids.has(q.id)) {
      throw new Error('Business question IDs must be unique, 1-64 letters, digits, underscores or hyphens.');
    }
    ids.add(q.id);
    const result = { id: q.id };
    for (const field of ['question', 'metric', 'grouping', 'dateBasis', 'filters']) {
      if (typeof q[field] !== 'string' || !q[field].trim() || q[field].length > 4000) {
        throw new Error(`Business question ${field} must be nonempty text up to 4000 characters; use "unspecified" when unknown.`);
      }
      result[field] = q[field];
    }
    return result;
  });
}
