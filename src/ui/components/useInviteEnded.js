import { useEffect, useState } from 'react';

// True once an invite is past its time, so its code is not shown any longer.
export function useInviteEnded(invite) {
  const [endedInvite, setEndedInvite] = useState(null);
  useEffect(() => {
    if (!invite?.expiresAt) return;
    const timer = setTimeout(() => setEndedInvite(invite), Math.max(0, invite.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [invite]);
  return !!invite && endedInvite === invite;
}
