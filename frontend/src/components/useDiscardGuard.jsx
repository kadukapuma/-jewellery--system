import { useState } from 'react';
import ConfirmDialog from './ConfirmDialog';

// Asks "Discard changes?" before a form with unsaved edits is closed.
// Use the returned requestClose for the ✕ and Cancel buttons, and render `guard` inside the form.
export default function useDiscardGuard(dirty, onClose) {
  const [asking, setAsking] = useState(false);
  const requestClose = () => (dirty ? setAsking(true) : onClose());
  const guard = (
    <ConfirmDialog
      open={asking}
      title="Discard changes?"
      message="You have changes that are not saved. Close this form and lose them?"
      confirmText="Discard"
      color="error"
      onConfirm={() => { setAsking(false); onClose(); }}
      onClose={() => setAsking(false)}
    />
  );
  return [requestClose, guard];
}
