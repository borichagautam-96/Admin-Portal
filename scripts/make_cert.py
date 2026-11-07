"""
Create a self-signed HTTPS certificate for the portal.

    python scripts/make_cert.py                       # certs/portal.crt + certs/portal.key
    python scripts/make_cert.py --host portal.company.local --host 10.1.2.3

It is meant for testing and for internal use until IT issues a certificate from the company CA.
For production, ask IT for a certificate signed by the corporate CA and point SSL_CERTFILE /
SSL_KEYFILE at it (see DEPLOYMENT_GUIDE.md); browsers then trust it with no warning.

The certificate lists this computer's names and addresses so it matches however people reach the
portal. Browsers only trust it after the .crt file is added to the Trusted Root store.
"""
import argparse
import datetime
import ipaddress
import os
import socket

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def local_names():
    names, addrs = {'localhost'}, {'127.0.0.1', '::1'}
    try:
        names.add(socket.gethostname())
        names.add(socket.getfqdn())
        for info in socket.getaddrinfo(socket.gethostname(), None):
            addrs.add(info[4][0].split('%')[0])
    except OSError:
        pass
    return names, addrs


def generate(cert_path, key_path, hosts=(), days=397):
    names, addrs = local_names()
    for h in hosts:
        try:
            addrs.add(str(ipaddress.ip_address(h)))
        except ValueError:
            names.add(h)
    sans = [x509.DNSName(n) for n in sorted(names) if n]
    for a in sorted(addrs):
        try:
            sans.append(x509.IPAddress(ipaddress.ip_address(a)))
        except ValueError:
            pass
    key = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'L&T SSC Admin Portal'),
        x509.NameAttribute(NameOID.COMMON_NAME, sorted(names)[0] if names else 'localhost'),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder()
            .subject_name(subject).issuer_name(subject).public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(minutes=5))
            .not_valid_after(now + datetime.timedelta(days=days))
            .add_extension(x509.SubjectAlternativeName(sans), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.KeyUsage(digital_signature=True, key_encipherment=False, content_commitment=False,
                                         data_encipherment=False, key_agreement=True, key_cert_sign=False,
                                         crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .sign(key, hashes.SHA256()))
    os.makedirs(os.path.dirname(os.path.abspath(cert_path)), exist_ok=True)
    with open(key_path, 'wb') as fh:
        fh.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    with open(cert_path, 'wb') as fh:
        fh.write(cert.public_bytes(serialization.Encoding.PEM))
    return sorted(names), sorted(addrs)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--host', action='append', default=[], help='extra DNS name or IP address to include (repeatable)')
    ap.add_argument('--days', type=int, default=397)
    ap.add_argument('--cert', default=os.path.join(ROOT, 'certs', 'portal.crt'))
    ap.add_argument('--key', default=os.path.join(ROOT, 'certs', 'portal.key'))
    args = ap.parse_args()
    names, addrs = generate(args.cert, args.key, args.host, args.days)
    print('Certificate:', args.cert)
    print('Private key:', args.key, '(keep it secret; never commit or share it)')
    print('Valid for  :', ', '.join(names + addrs))
    print()
    print('Next: set SSL_CERTFILE and SSL_KEYFILE in .env (see .env.example) and restart the portal.')


if __name__ == '__main__':
    main()
