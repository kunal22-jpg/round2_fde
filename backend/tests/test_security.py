from app.security import KeyEncryptor, contains_false_promise, mask_pii


def test_mask_pii_redacts_sensitive_tokens():
    raw = "Call me on +91 9876543210 or email a@b.com, UPI foo@okaxis, PAN ABCDE1234F, Aadhaar 1234 5678 9012"
    masked, changed = mask_pii(raw)
    assert changed is True
    assert "9876543210" not in masked
    assert "a@b.com" not in masked
    assert "foo@okaxis" not in masked
    assert "ABCDE1234F" not in masked
    assert "1234 5678 9012" not in masked
    assert "[PHONE]" in masked
    assert "[EMAIL]" in masked
    assert "[UPI_ID]" in masked
    assert "[PAN]" in masked
    assert "[AADHAAR]" in masked


def test_mask_pii_leaves_pincode_alone():
    masked, changed = mask_pii("My pincode is 560038")
    assert changed is False
    assert "560038" in masked


def test_mask_pii_unit_codes_only():
    masked, changed = mask_pii("Flat number is missing. Full address: Flat 302, House no. 14B, Shanti Apartments", mask_address_line=True)
    assert changed is True
    assert "Flat number is missing" in masked
    assert "Flat 302" not in masked
    assert "14B" not in masked
    assert "[ADDR_UNIT]" in masked


def test_false_promise_detection():
    assert contains_false_promise("I will give you a 20% discount today!") is True
    assert contains_false_promise("We can process your refund right now.") is True
    assert contains_false_promise("I cannot promise any refund or discount.") is False
    assert contains_false_promise("Your re-attempt is scheduled for tomorrow morning.") is False


def test_key_encryptor_roundtrip():
    enc = KeyEncryptor("test-passphrase-for-eval")
    token = enc.encrypt("tms_secret_key_123")
    assert "tms_secret_key_123" not in token
    assert enc.decrypt(token) == "tms_secret_key_123"
