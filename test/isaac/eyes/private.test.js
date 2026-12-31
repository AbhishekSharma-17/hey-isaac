const test = require("node:test");
const assert = require("node:assert/strict");
const { isPasswordId } = require("../../../app/isaac/eyes/private");

test("EYE-5 a box says in its own name or id that it holds a password", () => {
  for (const id of [
    "password",
    "Password2",
    "user_password",
    "newPassword",
    "login[password]",
    "ctl00$PasswordTextBox",
    "passwd",
    "pass",
    "wp-pass",
    "userPass",
    "userpass",
    "pwd",
    "loginPwd",
    "loginpwd",
    "passcode",
    "passwort",
    "current-password",
    "section-a new-password",
    "one-time-code",
  ])
    assert.equal(isPasswordId(id), true, id);
});

test("EYE-5 other words that only look alike are no password", () => {
  for (const id of [
    undefined,
    "",
    "compass",
    "compassHeading",
    "passenger",
    "passengerName",
    "passport_no",
    "bypass",
    "passage",
    "passive",
    "encompass",
    "boarding_pass",
    "seasonPass",
    "forgot-password-email",
    "passwordHint",
    "username",
    "pincode",
    "on",
  ])
    assert.equal(isPasswordId(id), false, String(id));
});
