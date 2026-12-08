import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

// 📇 Import contacts (the owner, 8 Dec 2026): your phone's contacts, each with an Invite button that opens a text
// message to them with your username and the App Store link. The contacts are only read on this phone: nothing is
// sent to Peekaboo's server, and nothing is saved.
//
// Reading contacts is a native part of the app (expo-contacts). An app built before it was added doesn't have it –
// then CONTACTS_AVAILABLE is false and the "Import contacts" button is hidden. (Its top level throws on such a
// build, so it is only loaded once we know it is there.)
type ContactsModule = typeof import('expo-contacts/legacy');
const Contacts: ContactsModule | null = requireOptionalNativeModule('ExpoContacts')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-contacts/legacy')
  : null;

export const CONTACTS_AVAILABLE = Contacts !== null;

// One person from your contacts, ready to show.
export type ContactRow = {
  id: string;
  name: string;
  phone: string;
};

// What the phone gave us for one contact (only the parts we use).
export type RawContact = {
  id?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  phoneNumbers?: { number?: string; label?: string; isPrimary?: boolean }[];
};

// The number to text: the mobile one if there is one, else the main one, else the first.
function bestNumber(phones: RawContact['phoneNumbers']): string | null {
  const numbers = (phones ?? []).filter((phone) => (phone.number ?? '').replace(/[^\d]/g, '').length >= 3);
  if (numbers.length === 0) return null;
  const mobile = numbers.find((phone) => /mobile|cell|iphone/i.test(phone.label ?? ''));
  const main = numbers.find((phone) => phone.isPrimary);
  return (mobile ?? main ?? numbers[0]).number!.trim();
}

// Contacts → rows: only people with a phone number, named (a number alone shows as the name), A to Z.
export function contactRows(contacts: RawContact[]): ContactRow[] {
  const seen = new Set<string>();
  const rows: ContactRow[] = [];
  for (const contact of contacts) {
    const phone = bestNumber(contact.phoneNumbers);
    if (!phone) continue;
    const id = contact.id ?? `${contact.name}-${phone}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const name = (contact.name || [contact.firstName, contact.lastName].filter(Boolean).join(' ')).trim() || phone;
    rows.push({ id, name, phone });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

// Rows whose name or number has the search words in it (capital letters and spaces in numbers don't matter).
export function searchContacts(rows: ContactRow[], words: string): ContactRow[] {
  const query = words.trim().toLowerCase();
  if (!query) return rows;
  const digits = query.replace(/[^\d]/g, '');
  return rows.filter(
    (row) => row.name.toLowerCase().includes(query) || (digits.length >= 3 && row.phone.replace(/[^\d]/g, '').includes(digits)),
  );
}

// The link that opens a text message to this number with the words already in it. iPhones want "&body=",
// Android "?body=".
export function smsLink(phone: string, body: string, os: string = Platform.OS): string {
  const number = phone.replace(/[^\d+]/g, '');
  return `sms:${number}${os === 'ios' ? '&' : '?'}body=${encodeURIComponent(body)}`;
}

export type ContactsResult =
  // You said no (or said no before): the phone's Settings is the only place to change it.
  | { kind: 'denied' }
  // `limited`: on iPhone you shared only some contacts – you can pick more.
  | { kind: 'ok'; rows: ContactRow[]; limited: boolean };

// Asks to read your contacts (the phone's own pop-up, the first time), then reads them.
export async function loadContacts(): Promise<ContactsResult> {
  if (!Contacts) return { kind: 'denied' };
  const permission = await Contacts.requestPermissionsAsync();
  if (permission.status !== 'granted') return { kind: 'denied' };
  const { data } = await Contacts.getContactsAsync({
    fields: [Contacts.Fields.Name, Contacts.Fields.FirstName, Contacts.Fields.LastName, Contacts.Fields.PhoneNumbers],
  });
  return { kind: 'ok', rows: contactRows(data as RawContact[]), limited: permission.accessPrivileges === 'limited' };
}

// iPhone, when you shared only some contacts: the phone's own screen to pick more.
export async function pickMoreContacts(): Promise<void> {
  if (!Contacts || Platform.OS !== 'ios') return;
  await Contacts.presentAccessPickerAsync();
}
