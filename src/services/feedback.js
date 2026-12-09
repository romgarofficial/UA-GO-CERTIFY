import Swal from 'sweetalert2';

const base = {
  buttonsStyling: true,
  heightAuto: false,
  customClass: {
    popup: 'feedback-modal',
    title: 'feedback-title',
    htmlContainer: 'feedback-text',
    confirmButton: 'feedback-confirm',
    cancelButton: 'feedback-cancel',
  },
  showClass: { popup: 'feedback-pop' },
  hideClass: { popup: 'feedback-out' },
};

export function notifySuccess(title, text) {
  return Swal.fire({ ...base, icon: 'success', title, text, confirmButtonText: 'Continue' });
}

export function notifyError(text, title = 'Unable to continue') {
  return Swal.fire({
    ...base, icon: 'error', title, text: text || 'Unable to complete your request.', confirmButtonText: 'Close',
  });
}

export async function confirmAction({ title, text, confirmText = 'Confirm' }) {
  const result = await Swal.fire({
    ...base,
    icon: 'warning',
    title,
    text,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: 'Cancel',
    focusCancel: true,
  });
  return result.isConfirmed;
}
