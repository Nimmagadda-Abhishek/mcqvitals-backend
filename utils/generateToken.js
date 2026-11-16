const jwt = require('jsonwebtoken');

const generateToken = (id, sessionVersion) => {
    return jwt.sign({ id, sessionVersion }, process.env.JWT_SECRET, {
        expiresIn: '30d',
    });
};

module.exports = generateToken;
