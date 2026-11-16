const User = require('../models/User');
const generateToken = require('../utils/generateToken');
const sendEmail = require('../utils/sendEmail');

const generateOtp = () => {
    return String(Math.floor(100000 + Math.random() * 900000)); // 6-digit OTP
};

const addOneCalendarMonth = (date) => {
    const result = new Date(date);
    const dayOfMonth = result.getDate();
    result.setDate(1);
    result.setMonth(result.getMonth() + 1);
    const lastDayOfMonth = new Date(
        result.getFullYear(),
        result.getMonth() + 1,
        0
    ).getDate();
    result.setDate(Math.min(dayOfMonth, lastDayOfMonth));
    return result;
};

// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
    const { name, email, password } = req.body;

    const userExists = await User.findOne({ email });

    if (userExists) {
        res.status(400);
        throw new Error('User already exists');
    }

    const user = await User.create({
        name,
        email,
        password,
        role: 'student',
        isApproved: true,
        subscription: {
            plan: 'monthly',
            status: 'active',
            expiryDate: addOneCalendarMonth(new Date()),
            isTrial: true,
        },
    });

    if (!user) {
        res.status(400);
        throw new Error('Invalid user data');
    }



    res.status(201).json({
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        token: generateToken(user._id, user.sessionVersion),
        isApproved: user.isApproved,
        subscription: user.subscription,
    });
};

// @desc    Auth user & get token
// @route   POST /api/auth/login
// @access  Public
const authUser = async (req, res) => {
    const { email, password } = req.body;

    const user = await User.findOne({ email });

    if (user && (await user.matchPassword(password))) {
        const activeUser = await User.findByIdAndUpdate(
            user._id,
            { $inc: { sessionVersion: 1 } },
            { new: true }
        );

        if (!activeUser) {
            res.status(401);
            throw new Error('Invalid email or password');
        }

        res.json({
            _id: activeUser._id,
            name: activeUser.name,
            email: activeUser.email,
            role: activeUser.role,
            token: generateToken(activeUser._id, activeUser.sessionVersion),
            isApproved: activeUser.isApproved,
            subscription: activeUser.subscription,
        });
    } else {
        res.status(401);
        throw new Error('Invalid email or password');
    }
};

// @desc    Get user profile
// @route   GET /api/auth/profile
// @access  Private
const getUserProfile = async (req, res) => {
    const user = await User.findById(req.user._id);

    if (user) {
        res.json({
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
            stats: user.stats,
            profileImage: user.profileImage,
            subscription: user.subscription,
        });
    } else {
        res.status(404);
        throw new Error('User not found');
    }
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
const updateUserProfile = async (req, res) => {
    const user = await User.findById(req.user._id);

    if (user) {
        // Only allow academicBio and profileImage updates
        user.academicBio = req.body.academicBio || user.academicBio;
        
        // If file was uploaded via multer-s3 middleware
        if (req.file && req.file.location) {
            user.profileImage = req.file.location;
        }

        const updatedUser = await user.save();

        res.json({
            _id: updatedUser._id,
            name: updatedUser.name,
            email: updatedUser.email,
            role: updatedUser.role,
            academicBio: updatedUser.academicBio,
            profileImage: updatedUser.profileImage,
            stats: updatedUser.stats,
            subscription: updatedUser.subscription,
        });
    } else {
        res.status(404);
        throw new Error('User not found');
    }
};

// @desc    Request password reset OTP
// @route   POST /api/auth/forgot-password
// @access  Public
const requestPasswordResetOtp = async (req, res) => {
    const { email } = req.body;

    if (!email) {
        res.status(400);
        throw new Error('Email is required');
    }

    const user = await User.findOne({ email });

    // For security, do not reveal whether user exists
    if (!user) {
        return res.json({ message: 'If the email exists, an OTP has been sent.' });
    }

    const otp = generateOtp();
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    user.passwordResetOtp = otp;
    user.passwordResetOtpExpires = otpExpires;
    await user.save();

    await sendEmail({
        to: user.email,
        subject: 'Password reset OTP',
        text: `Hi Scholar, Your OTP for reset password is: ${otp}. It expires in 10 minutes.`,
        html: `<p>HI Scholar, Your OTP for reset password is: <b>${otp}</b>.</p><p>It expires in 10 minutes.</p>`,
    });

    return res.json({ message: 'OTP sent to your email.' });
};

// @desc    Confirm password reset using OTP
// @route   POST /api/auth/reset-password
// @access  Public
const confirmPasswordReset = async (req, res) => {
    const { email, otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
        res.status(400);
        throw new Error('Email, otp, and newPassword are required');
    }

    const user = await User.findOne({ email });

    if (!user || !user.passwordResetOtp || !user.passwordResetOtpExpires) {
        res.status(400);
        throw new Error('Invalid OTP request');
    }

    const isExpired = new Date(user.passwordResetOtpExpires).getTime() < Date.now();
    if (isExpired) {
        res.status(400);
        throw new Error('OTP has expired');
    }

    if (String(user.passwordResetOtp) !== String(otp)) {
        res.status(400);
        throw new Error('Invalid OTP');
    }

    user.password = newPassword;
    user.passwordResetOtp = null;
    user.passwordResetOtpExpires = null;

    await user.save();

    return res.json({ message: 'Password has been reset successfully.' });
};

module.exports = {
    registerUser,
    authUser,
    getUserProfile,
    updateUserProfile,
    requestPasswordResetOtp,
    confirmPasswordReset,
};
