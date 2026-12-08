import { useState } from 'react';

// Checks fields such as phone / NIC / email while they are typed.
// checks = { phone: (value, typing) => message | null, ... }
// - While typing, only certain mistakes show (letters, too long, a wrong birth year...).
// - When the field is left (blur) or the form is saved, the full check runs ("too short" too),
//   and from then on the full check runs on every key, so the error clears as soon as the value is right.
export default function useLiveChecks(checks, setErrors) {
  const [touched, setTouched] = useState({});
  const run = (name, value, typing) => checks[name]?.(value, typing) || undefined;

  return {
    change(name, value) {
      if (!checks[name]) return;
      setErrors((prev) => ({ ...prev, [name]: run(name, value, !touched[name]) }));
    },
    blur(name, value) {
      if (!checks[name] || !String(value ?? '').trim()) return;
      setTouched((prev) => ({ ...prev, [name]: true }));
      setErrors((prev) => ({ ...prev, [name]: run(name, value, false) }));
    },
    // Full check of every field, for Save. Returns { field: message } for the ones with a problem.
    all(form) {
      const problems = {};
      for (const name of Object.keys(checks)) {
        const message = run(name, form[name], false);
        if (message) problems[name] = message;
      }
      setTouched(Object.fromEntries(Object.keys(checks).map((k) => [k, true])));
      return problems;
    },
  };
}
