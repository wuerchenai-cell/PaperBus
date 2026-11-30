/** 主进程入口：纯变换核心已上移 shared（renderer 共用，错误类型为 shared 的 ChartTransformError）；此处按原路径再导出，保持既有引用稳定。 */
export{makeTransform,validateCalibrationShape,ChartTransformError}from'../../shared/chart-transform';
export type{CalibrationPoint,AxisCalibration,ChartCalibration}from'../../shared/chart-transform';
