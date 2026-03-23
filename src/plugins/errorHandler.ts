import { FastifyInstance } from "fastify";
import { ApiError, toErrorResponse } from "../services/errors.js";

export const registerErrorHandler = async (app: FastifyInstance) => {
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApiError) {
      return reply.status(err.statusCode).send(toErrorResponse(err.code, err.message, err.details));
    }

    request.log?.error(err);
    return reply.status(500).send(toErrorResponse("INTERNAL_ERROR", "Internal server error"));
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send(toErrorResponse("NOT_FOUND", "Route not found"));
  });
};
