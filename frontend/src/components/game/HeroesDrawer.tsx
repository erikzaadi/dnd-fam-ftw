import { useEffect, useRef } from 'react';
import { PartyEditor } from '../../pages/CharacterAssembly';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import type { Session } from '../../types';

interface Props {
  session: Session;
  onChange: (next: Session) => void;
  onClose: () => void;
}

export function HeroesDrawer({ session, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useOverlayLayer(onClose);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label="Heroes"
      onCancel={event => event.preventDefault()}
      className="ml-auto h-dvh max-h-dvh w-full max-w-3xl bg-slate-950 text-slate-100 backdrop:bg-black/70 open:flex open:flex-col"
    >
      <button onClick={onClose} className="mr-4 mt-4 self-end rounded-xl bg-slate-800 px-4 py-3 font-bold">Close heroes</button>
      <PartyEditor id={session.id} session={session} onChange={onChange} />
    </dialog>
  );
}
