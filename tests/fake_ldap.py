"""
A tiny fake domain controller for tests: it speaks real LDAP over TCP (bind, search, unbind), so the portal's own LDAP code
and a real Docker container can sign people in against it.

    server = FakeLdap(users={'ldapuser1': {'password': 'Domain#Pass1', 'cn': 'LDAP, USER', 'mail': 'ldap.user@example.com', 'l': 'Powai'}})
    server.start()            # listens on a free port: server.port
    ...
    server.stop()

A bind is accepted only when the user name (the part before "@") is in `users` and the password matches; anything else gets
"invalid credentials", which is exactly what Active Directory answers for an unknown PS number. `server.binds` records what
was asked. No encryption: tests set LDAP_START_TLS=false and LDAP_ALLOW_INSECURE=true.
"""
import socket
import socketserver
import threading

from pyasn1.codec.ber import decoder, encoder
from ldap3.protocol.rfc4511 import (AttributeDescription, AttributeValue, BindResponse, LDAPDN, LDAPMessage, LDAPString,
                                    MessageID, PartialAttribute, PartialAttributeList, ProtocolOp, ResultCode,
                                    SearchResultDone, SearchResultEntry, Vals)


def _message(message_id, name, op):
    msg = LDAPMessage()
    msg['messageID'] = MessageID(message_id)
    protocol_op = ProtocolOp()
    protocol_op[name] = op
    msg['protocolOp'] = protocol_op
    return encoder.encode(msg)


def _result(op, code):
    op['resultCode'] = ResultCode(code)
    op['matchedDN'] = LDAPDN('')
    op['diagnosticMessage'] = LDAPString('')
    return op


class _Handler(socketserver.BaseRequestHandler):
    def handle(self):
        fake = self.server.fake
        buffer = b''
        current_user = None
        while True:
            try:
                chunk = self.request.recv(65536)
            except OSError:
                return
            if not chunk:
                return
            buffer += chunk
            while buffer:
                try:
                    msg, rest = decoder.decode(buffer, asn1Spec=LDAPMessage())
                except Exception:
                    break                                           # incomplete: wait for more bytes
                buffer = rest
                message_id = int(msg['messageID'])
                kind = msg['protocolOp'].getName()
                if kind == 'bindRequest':
                    request = msg['protocolOp']['bindRequest']
                    name = str(request['name'])
                    password = bytes(request['authentication']['simple']).decode('utf-8', 'replace')
                    user = fake.users.get(name.split('@')[0].lower())
                    ok = bool(user) and user['password'] == password and bool(password)
                    fake.binds.append((name, ok))
                    current_user = name.split('@')[0].lower() if ok else None
                    self.request.sendall(_message(message_id, 'bindResponse', _result(BindResponse(), 'success' if ok else 'invalidCredentials')))
                elif kind == 'searchRequest':
                    user = fake.users.get(current_user or '')
                    if user:
                        entry = SearchResultEntry()
                        entry['object'] = LDAPDN('CN=%s,DC=fake,DC=com' % user.get('cn', current_user))
                        attrs = PartialAttributeList()
                        for i, key in enumerate(('cn', 'mail', 'l')):
                            if user.get(key):
                                attr = PartialAttribute()
                                attr['type'] = AttributeDescription(key)
                                vals = Vals()
                                vals[0] = AttributeValue(user[key])
                                attr['vals'] = vals
                                attrs[len(attrs)] = attr
                        entry['attributes'] = attrs
                        self.request.sendall(_message(message_id, 'searchResEntry', entry))
                    self.request.sendall(_message(message_id, 'searchResDone', _result(SearchResultDone(), 'success')))
                elif kind == 'unbindRequest':
                    return
                else:
                    return


class _Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class FakeLdap:
    def __init__(self, users=None, host='0.0.0.0', port=0):
        self.users = {k.lower(): v for k, v in (users or {}).items()}
        self.binds = []
        self._server = _Server((host, port), _Handler)
        self._server.fake = self
        self.port = self._server.server_address[1]
        self._thread = None

    def start(self):
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def stop(self):
        self._server.shutdown()
        self._server.server_close()


if __name__ == '__main__':
    import sys
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 3890
    fake = FakeLdap({'ldapuser1': {'password': 'Domain#Pass1', 'cn': 'LDAP, USER', 'mail': 'ldap.user@example.com', 'l': 'Powai'}}, port=port).start()
    print('fake domain controller on port', fake.port, '(user ldapuser1 / Domain#Pass1); Ctrl+C to stop')
    threading.Event().wait()
