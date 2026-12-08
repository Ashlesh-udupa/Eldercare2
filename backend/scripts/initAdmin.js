'use strict';
/**
 * ELDERCARE — Secure Administrator Initialization Script
 * Prompts the operator via terminal to create the initial Administrator account.
 * No credentials are hardcoded or pre-populated.
 */

require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcryptjs');
const { pool } = require('../database/db');
const { validatePasswordStrength } = require('../utils/passwordValidator');
const { validateUserFields } = require('../utils/userValidation');

function askQuestion(rl, query, hidden = false) {
  return new Promise(resolve => {
    if (!hidden) {
      rl.question(query, answer => resolve(answer.trim()));
    } else {
      process.stdout.write(query);
      const stdin = process.stdin;
      const oldRaw = stdin.isRaw;
      if (stdin.setRawMode) stdin.setRawMode(true);
      stdin.resume();
      let input = '';
      const onData = (ch) => {
        ch = ch + '';
        switch (ch) {
          case '\n':
          case '\r':
          case '\u0004':
            stdin.setRawMode(oldRaw);
            stdin.pause();
            stdin.removeListener('data', onData);
            process.stdout.write('\n');
            resolve(input.trim());
            break;
          case '\u0003':
            process.exit();
            break;
          case '\u007f':
          case '\b':
            if (input.length > 0) {
              input = input.slice(0, -1);
              process.stdout.write('\b \b');
            }
            break;
          default:
            input += ch;
            process.stdout.write('*');
            break;
        }
      };
      stdin.on('data', onData);
    }
  });
}

async function run() {
  console.log('\n====================================================');
  console.log('       ELDERCARE — Administrator Account Setup');
  console.log('====================================================\n');

  try {
    const [rows] = await pool.query("SELECT COUNT(*) as count FROM users WHERE role = 'ADMINISTRATOR'");
    if (rows && rows[0] && rows[0].count > 0) {
      console.log('[Notice] An Administrator account already exists in the database.');
      console.log('Administrator accounts must manage subsequent staff accounts through the application.');
      await pool.end();
      process.exit(0);
    }

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    console.log('Please enter the initial Administrator details:\n');

    let name = '';
    while (!name) {
      const candidate = await askQuestion(rl, 'Full Name: ');
      const check = validateUserFields({ name: candidate }, { partial: true });
      if (check.error) {
        console.log(check.error);
      } else {
        name = check.data.name;
      }
    }

    let email = '';
    while (!email) {
      const candidate = await askQuestion(rl, 'Email Address: ');
      const check = validateUserFields({ email: candidate }, { partial: true });
      if (check.error) {
        console.log(check.error);
      } else {
        email = check.data.email;
      }
    }

    let mobile = '';
    while (!mobile) {
      const candidate = await askQuestion(rl, 'Mobile Number (10-15 digits or +countrycode E.164): ');
      const check = validateUserFields({ mobile_number: candidate }, { partial: true });
      if (check.error) {
        console.log(check.error);
      } else {
        mobile = check.data.mobile_number;
      }
    }

    let password = '';
    while (!password) {
      const candidate = await askQuestion(rl, 'Password (min 8 chars, upper/lower/number/symbol): ', true);
      const strength = validatePasswordStrength(candidate);
      if (!strength.valid) {
        console.log(strength.error);
      } else {
        password = candidate;
      }
    }

    rl.close();

    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      'INSERT INTO users (name, email, mobile_number, password_hash, role, status) VALUES (?, ?, ?, ?, ?, ?)',
      [name, email, mobile, passwordHash, 'ADMINISTRATOR', 'ACTIVE']
    );

    console.log('\n[Success] Administrator account created successfully.');
    console.log('You can now log in through the application using your registered email or mobile number.');
    console.log('====================================================\n');
  } catch (err) {
    console.error('\n[Error] Setup failed:', err.message);
  } finally {
    await pool.end();
  }
}

run();
