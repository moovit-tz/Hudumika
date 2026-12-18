import React, { useState } from 'react';
import { Icon } from './Icon.js';
import { PersonAvatar } from './PersonAvatar.js';
import { Button } from './ui/button.js';
import { forgetAccount, type KnownAccount } from '../lib/knownAccounts.js';

/**
 * Google's "Choose an account" list for people who use several workspaces on one browser.
 * The account signed in now is marked; the rest are signed out and ask for their usual
 * sign-in once picked. "Remove an account" takes one off this browser only.
 */
export function AccountChooser({ accounts, currentId, onPick, onAnother }: {
  accounts: KnownAccount[];
  currentId: string | null;
  onPick: (account: KnownAccount) => void;
  onAnother: () => void;
}) {
  const [removing, setRemoving] = useState(false);
  // No userId: before sign-in the photo can't be fetched, so initials stand in.
  const avatar = (a: KnownAccount) => <PersonAvatar name={a.name} size={34} hideStatus />;

  return (
    <div className="acct-chooser">
      <ul className="acct-list" aria-label="Accounts on this browser">
        {accounts.map(a => {
          const current = a.id === currentId;
          return (
            <li key={a.id}>
              {removing ? (
                <div className="acct-row" data-removing="">
                  {avatar(a)}
                  <span className="acct-who"><strong>{a.name}</strong><span>{a.email}</span></span>
                  <Button type="button" variant="ghost" size="sm" className="acct-remove" onClick={() => forgetAccount(a.id)} aria-label={`Remove ${a.email} from this browser`}>
                    <Icon name="minusCircle" size={18} />
                  </Button>
                </div>
              ) : (
                <button type="button" className="acct-row" onClick={() => onPick(a)} data-ui-native-button="">
                  {avatar(a)}
                  <span className="acct-who">
                    <strong>{a.name}</strong>
                    <span>{a.email}</span>
                    {a.workspace && <span className="acct-ws">{a.workspace}</span>}
                  </span>
                  <span className="acct-state">{current ? 'Signed in' : 'Signed out'}</span>
                </button>
              )}
            </li>
          );
        })}
        {!removing && (
          <li>
            <button type="button" className="acct-row acct-row--action" onClick={onAnother} data-ui-native-button="">
              <span className="acct-action-icon"><Icon name="user" size={20} /></span>
              <span className="acct-who"><strong>Use another account</strong></span>
            </button>
          </li>
        )}
        <li>
          <button type="button" className="acct-row acct-row--action" onClick={() => setRemoving(r => !r)} data-ui-native-button="">
            <span className="acct-action-icon"><Icon name={removing ? 'check' : 'userMinus'} size={20} /></span>
            <span className="acct-who"><strong>{removing ? 'Done' : 'Remove an account'}</strong></span>
          </button>
        </li>
      </ul>
    </div>
  );
}
