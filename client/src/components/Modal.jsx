import { useEffect, useId, useRef } from 'react';
import { CloseButton } from './ui';

/** Native dialogs provide focus containment and background inertness; restore focus on dismissal. */
export function Modal({ title, description, onClose, busy = false, children }) {
  const ref = useRef(null);
  const id = useId();

  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    dialog.showModal();

    return () => {
      dialog.close();
      previous?.focus();
    };
  }, []);

  function handleCancel(event) {
    event.preventDefault();

    if (!busy) {
      onClose();
    }
  }

  return (
    <dialog ref={ref} className="modal" aria-labelledby={id} onCancel={handleCancel}>
      <div className="modal-heading">
        <div>
          <h2 id={id}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {!busy && <CloseButton onClick={onClose} />}
      </div>
      {children}
    </dialog>
  );
}
