const Joi = require('joi');

// ---- Schemas ----
const messageCreateSchema = Joi.object({
  title: Joi.string().min(1).max(256).required(),
  description: Joi.string().max(4096).allow('').default(''),
  footer: Joi.string().max(2048).allow('').default(''),
  embedColor: Joi.string().pattern(/^#[0-9a-f]{6}$/i).default('#2ecc71'),
  channelId: Joi.string().allow(null).default(null),
  guildId: Joi.string().allow(null).default(null),
  locked: Joi.boolean().default(false),
  displayOrder: Joi.number().integer().min(0).default(0),
});

const messageUpdateSchema = Joi.object({
  title: Joi.string().min(1).max(256),
  description: Joi.string().max(4096).allow(''),
  footer: Joi.string().max(2048).allow(''),
  embedColor: Joi.string().pattern(/^#[0-9a-f]{6}$/i),
  channelId: Joi.string().allow(null),
  guildId: Joi.string().allow(null),
  locked: Joi.boolean(),
  displayOrder: Joi.number().integer().min(0),
});

const buttonCreateSchema = Joi.object({
  label: Joi.string().min(1).max(80).required(),
  emoji: Joi.string().max(20).allow('', null).default(null),
  style: Joi.number().integer().min(1).max(4).default(1),
  value: Joi.number().integer().allow(null).default(null),
  displayOrder: Joi.number().integer().min(0).default(0),
});

const buttonUpdateSchema = Joi.object({
  label: Joi.string().min(1).max(80),
  emoji: Joi.string().max(20).allow('', null),
  style: Joi.number().integer().min(1).max(4),
  value: Joi.number().integer().allow(null),
  displayOrder: Joi.number().integer().min(0),
});

// ---- Validation middleware ----
function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body);
    if (error) {
      return res.status(400).json({
        ok: false,
        code: 'INVALID_DATA',
        message: error.details[0].message,
        field: error.details[0].path[0],
      });
    }
    req.validatedBody = value;
    next();
  };
}

module.exports = {
  messageCreateSchema,
  messageUpdateSchema,
  buttonCreateSchema,
  buttonUpdateSchema,
  validate,
};