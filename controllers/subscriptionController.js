const crypto = require('crypto');
const Razorpay = require('razorpay');
const User = require('../models/User');
const SubscriptionOrder = require('../models/SubscriptionOrder');

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID || 'mock_key_id',
    key_secret: process.env.RAZORPAY_KEY_SECRET || 'mock_key_secret'
});

const hasActiveTrial = (subscription) =>
    subscription?.isTrial &&
    subscription.expiryDate &&
    new Date(subscription.expiryDate) > new Date();

// @desc    Create a one-time Razorpay payment order
// @route   POST /api/subscription/order
// @access  Private
const createOrder = async (req, res) => {
    try {
        if (hasActiveTrial(req.user.subscription)) {
            return res.status(400).json({ message: 'Your free Pro trial is active' });
        }

        const { plan } = req.body;
        if (!['monthly', 'yearly'].includes(plan)) {
            return res.status(400).json({ message: 'Invalid plan selected' });
        }

        const amount = plan === 'monthly' ? 299 * 100 : 1499 * 100; // Amount in paise

        let order;
        if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_ID !== 'mock_key_id') {
            order = await razorpay.orders.create({
                amount,
                currency: 'INR',
                receipt: `${req.user._id}-${Date.now()}`
            });
        } else {
            order = {
                id: `order_mock_${Date.now()}`,
                amount,
                currency: 'INR'
            };
        }

        const subscriptionOrder = new SubscriptionOrder({
            userId: req.user._id,
            orderId: order.id,
            amount: amount / 100,
            plan
        });

        await subscriptionOrder.save();

        res.status(201).json({
            orderId: order.id,
            amount: amount,
            currency: 'INR',
            key: process.env.RAZORPAY_KEY_ID || 'mock_key_id'
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error creating order' });
    }
};

// @desc    Verify Razorpay Payment
// @route   POST /api/subscription/verify
// @access  Private
const verifyPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ message: 'Order ID, payment ID, and signature are required' });
        }

        const order = await SubscriptionOrder.findOne({
            orderId: razorpay_order_id,
            userId: req.user._id
        });
        if (!order) {
            return res.status(404).json({ message: 'Order not found' });
        }
        if (order.status === 'paid') {
            return res.json({ message: 'Payment verified successfully' });
        }

        let isAuthentic = false;

        if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_ID !== 'mock_key_id') {
            const body = `${razorpay_order_id}|${razorpay_payment_id}`;
            const expectedSignature = crypto
                .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
                .update(body)
                .digest('hex');
            isAuthentic = expectedSignature === razorpay_signature;
        } else {
            isAuthentic = true;
        }

        if (isAuthentic) {
            const user = await User.findById(req.user._id);
            if (!user) {
                return res.status(404).json({ message: 'User not found' });
            }

            order.status = 'paid';
            order.paymentId = razorpay_payment_id;
            await order.save();

            const expiryDate = new Date();
            if (order.plan === 'monthly') {
                expiryDate.setMonth(expiryDate.getMonth() + 1);
            } else if (order.plan === 'yearly') {
                expiryDate.setFullYear(expiryDate.getFullYear() + 1);
            }

            user.subscription = {
                plan: order.plan,
                status: 'active',
                expiryDate,
                isTrial: false
            };
            await user.save();

            res.json({ message: 'Payment verified successfully' });
        } else {
            order.status = 'failed';
            await order.save();
            res.status(400).json({ message: 'Invalid payment signature' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error verifying payment' });
    }
};

// @desc    Get User Subscription Billing History
// @route   GET /api/subscription/history
// @access  Private
const getSubscriptionHistory = async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        const orders = await SubscriptionOrder.find({ 
            userId: req.user._id,
            status: { $ne: 'created' }
        }).sort({ createdAt: -1 });

        const subscriptionIsActive = user.subscription?.status === 'active' &&
            user.subscription.expiryDate &&
            new Date(user.subscription.expiryDate) > new Date();
        const currentPlan = subscriptionIsActive ? user.subscription.plan : 'none';
        const nextBillingDate = subscriptionIsActive ? user.subscription.expiryDate : null;
        const isTrial = subscriptionIsActive && Boolean(user.subscription.isTrial);
        const amount = isTrial
            ? 0
            : currentPlan === 'yearly' ? 1499 : (currentPlan === 'monthly' ? 299 : 0);

        res.json({
            currentPlan,
            nextBillingDate,
            amount,
            isTrial,
            history: orders
        });
    } catch (error) {
        console.error('Fetch Subscription History Error:', error);
        res.status(500).json({ message: 'Server error fetching billing history' });
    }
};

const cancelSubscription = async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        if (!user) return res.status(404).json({ message: 'User not found' });
        
        user.subscription = {
            plan: 'none',
            status: 'inactive',
            expiryDate: null,
            isTrial: false
        };
        await user.save();
        
        res.json({ message: 'Subscription cancelled successfully' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error cancelling subscription' });
    }
};

// @desc    Create a one-time payment order to upgrade from monthly to yearly
// @route   POST /api/subscription/upgrade
// @access  Private
const upgradeSubscription = async (req, res) => {
    try {
        const { plan } = req.body;
        if (plan !== 'yearly') {
            return res.status(400).json({ message: 'Can only upgrade to a yearly plan' });
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        if (hasActiveTrial(user.subscription)) {
            return res.status(400).json({ message: 'Your free Pro trial is active' });
        }
        if (user.subscription.plan !== 'monthly' || user.subscription.status !== 'active') {
            return res.status(400).json({ message: 'Only active monthly users can upgrade' });
        }

        // Calculate prorated cost
        let proratedAmount = 1499; // default yearly cost
        const now = new Date();
        if (user.subscription.expiryDate && user.subscription.expiryDate > now) {
            const timeDiff = user.subscription.expiryDate - now;
            const daysLeft = Math.ceil(timeDiff / (1000 * 3600 * 24));
            // Value of remaining days on monthly plan (299 per 30 days)
            const remainingValue = (299 / 30) * daysLeft;
            proratedAmount = Math.max(0, 1499 - remainingValue);
        }

        const amountInPaise = Math.round(proratedAmount * 100);

        let order;
        if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_ID !== 'mock_key_id') {
            order = await razorpay.orders.create({
                amount: amountInPaise,
                currency: 'INR',
                receipt: `${req.user._id}-${Date.now()}`
            });
        } else {
            order = {
                id: `order_upgrade_mock_${Date.now()}`,
                amount: amountInPaise,
                currency: 'INR'
            };
        }

        const subscriptionOrder = new SubscriptionOrder({
            userId: req.user._id,
            orderId: order.id,
            amount: amountInPaise / 100,
            plan: 'yearly'
        });

        await subscriptionOrder.save();

        res.status(201).json({
            orderId: order.id,
            amount: amountInPaise,
            currency: 'INR',
            key: process.env.RAZORPAY_KEY_ID || 'mock_key_id',
            isUpgrade: true
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error creating upgrade order' });
    }
};

// @desc    Get all subscription plans
// @route   GET /api/subscription/plans
// @access  Private
const getSubscriptionPlans = async (req, res) => {
    try {
        const plans = [
            {
                id: 'monthly',
                name: 'Monthly Pro',
                price: 299,
                duration: '1 Month',
                features: [
                    'Unlimited access to all assessment modules',
                    'Comprehensive study resources',
                    'Detailed performance analytics',
                    'Priority support'
                ]
            },
            {
                id: 'yearly',
                name: 'Yearly Pro',
                price: 1499,
                duration: '1 Year',
                features: [
                    'Everything in Monthly plan',
                    'Save over 65% annually',
                    'Early access to new features',
                    'Dedicated mentor support'
                ]
            }
        ];
        res.json(plans);
    } catch (error) {
        res.status(500).json({ message: 'Server error fetching plans' });
    }
};

module.exports = { createOrder, verifyPayment, getSubscriptionHistory, cancelSubscription, upgradeSubscription, getSubscriptionPlans };
