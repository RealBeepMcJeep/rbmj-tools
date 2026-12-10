import { describe, expect, it } from 'vitest';
import * as openpgp from 'openpgp';
import { gpgEncryptMessage, gpgSignMessage, inspectArmoredKey } from '../../src/lib/gpg';

describe('OpenPGP encrypt, sign, and key inspection', () => {
  it('performs full encrypt+decrypt and cleartext/detached sign+verify round-trips', async () => {
    const passphrase = 'test-passphrase-2026';
    const { privateKey, publicKey } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'curve25519Legacy',
      userIDs: [{ name: 'Test User', email: 'test@example.com' }],
      passphrase,
      format: 'armored',
    });

    // Key inspection
    const pubInfo = await inspectArmoredKey(publicKey);
    expect(pubInfo.isPrivate).toBe(false);
    expect(pubInfo.primaryUserId).toContain('Test User');
    expect(pubInfo.fingerprint.replace(/\s/g, '').length).toBe(40);

    const privInfo = await inspectArmoredKey(privateKey);
    expect(privInfo.isPrivate).toBe(true);
    expect(privInfo.isDecrypted).toBe(false);

    // Encrypt -> Decrypt round-trip
    const secretMsg = 'Hello from rbmj-tools GPG!';
    const encryptedArmored = await gpgEncryptMessage(publicKey, secretMsg);
    expect(encryptedArmored).toContain('-----BEGIN PGP MESSAGE-----');

    const decryptedPriv = await openpgp.decryptKey({
      privateKey: await openpgp.readPrivateKey({ armoredKey: privateKey }),
      passphrase,
    });
    const decrypted = await openpgp.decrypt({
      message: await openpgp.readMessage({ armoredMessage: encryptedArmored }),
      decryptionKeys: decryptedPriv,
    });
    expect(decrypted.data).toBe(secretMsg);

    // Cleartext Sign -> Verify
    const cleartextSigned = await gpgSignMessage(privateKey, 'Signed body text', {
      passphrase,
      detached: false,
    });
    expect(cleartextSigned).toContain('-----BEGIN PGP SIGNED MESSAGE-----');
    const verifiedClear = await openpgp.verify({
      message: await openpgp.readCleartextMessage({ cleartextMessage: cleartextSigned }),
      verificationKeys: await openpgp.readKey({ armoredKey: publicKey }),
    });
    await expect(verifiedClear.signatures[0].verified).resolves.toBe(true);

    // Detached Sign -> Verify
    const detachedSig = await gpgSignMessage(privateKey, 'Detached body text', {
      passphrase,
      detached: true,
    });
    expect(detachedSig).toContain('-----BEGIN PGP SIGNATURE-----');
    const verifiedDetached = await openpgp.verify({
      message: await openpgp.createMessage({ text: 'Detached body text' }),
      signature: await openpgp.readSignature({ armoredSignature: detachedSig }),
      verificationKeys: await openpgp.readKey({ armoredKey: publicKey }),
    });
    await expect(verifiedDetached.signatures[0].verified).resolves.toBe(true);
  });
});
